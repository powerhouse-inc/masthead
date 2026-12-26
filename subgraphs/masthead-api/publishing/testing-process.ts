/** A step that has failed, as a database or a network does. */
export class StepFailed extends Error {
  override name = "StepFailed";
}

/**
 * A process that can be killed at any of its steps. A step is whatever leaves
 * the process and is waited for: a read, a write, a query, a call of the engine.
 * What was begun by then still happens, and nobody hears of it.
 */
type Async<TArgs extends unknown[], TResult> = (
  ...args: TArgs
) => Promise<TResult>;

const never = <T>() => new Promise<T>(() => {});
export const turn = () => new Promise<void>((go) => setImmediate(go));

export class Life {
  /** How many steps have been made, in all lives. */
  steps = 0;
  isDead = false;
  /** The step at which it ends: before that is done, or right after. */
  end?: { step: number; isDone: boolean };
  /** The step that fails, before anything of it is done, or right after. */
  fault?: { step: number; isDone: boolean };
  /** When one has failed last, and how many have. */
  failedAt = 0;
  failures = 0;
  onEnd: () => void = () => {};
  private number = 1;
  private open = 0;

  gate<TArgs extends unknown[], TResult>(
    run: Async<TArgs, TResult>,
  ): Async<TArgs, TResult> {
    return (...args) => {
      if (this.isDead) return never();
      const { number, end } = this;
      const ends = ++this.steps === end?.step;
      if (ends && !end?.isDone) {
        this.kill();
        return never();
      }
      const { fault } = this;
      const fails = this.steps === fault?.step;
      if (fails) {
        this.fault = undefined;
        this.failedAt = Date.now();
        this.failures++;
      }
      // Made here, so that it says who has asked.
      const failure = fails && new StepFailed(`Step ${this.steps}`);
      if (failure && !fault?.isDone) return Promise.reject(failure);
      this.open++;
      const task = run(...args)
        .then((result) => {
          if (failure) throw failure;
          return result;
        })
        .finally(() => this.open--);
      if (ends) {
        this.kill();
        task.catch(() => {});
        return never();
      }
      return new Promise((resolve, reject) => {
        const isAlive = () => !this.isDead && this.number === number;
        task.then(
          (result) => isAlive() && resolve(result),
          (error: Error) => isAlive() && reject(error),
        );
      });
    };
  }

  /** Puts the gate in front of methods, where they are. */
  gateAll(target: object, names: readonly string[]): void {
    const methods = target as Record<string, Async<unknown[], unknown>>;
    for (const name of names) {
      methods[name] = this.gate(methods[name].bind(target));
    }
  }

  kill(): void {
    this.isDead = true;
    this.end = undefined;
    this.onEnd();
  }

  /** Resolves once nothing is under way that ends by itself. */
  async quiet(): Promise<void> {
    for (let still = 0; still < 6;) {
      await turn();
      still = this.open === 0 ? still + 1 : 0;
    }
  }

  /** The next process starts, once the last one's writes are through. */
  async begin(): Promise<void> {
    await this.quiet();
    this.number++;
    this.isDead = false;
  }
}
