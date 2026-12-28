import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDrive } from "./open-drive.js";

const connect = vi.hoisted(() => ({
  addRemoteDrive: vi.fn(),
  openTarget: vi.fn(),
  getPHStore: vi.fn(),
}));
vi.mock("@powerhousedao/reactor-browser", () => connect);

const drive = {
  driveId: "drive-7",
  address: "https://switchboard.example/d/drive-7",
};
/** Connect with a reactor of its own, which keeps copies of drives. */
const find = vi.fn();
const withCopies = {
  reactorClient: { read: { find } },
  reactorClientModule: {
    reactorModule: { syncModule: { syncManager: {} } },
  },
};

beforeEach(() => vi.resetAllMocks());

describe("opening a new drive in Connect", () => {
  it("adds it by its address, waits until it is there, and goes to it", async () => {
    connect.getPHStore.mockReturnValue(withCopies);
    find.mockResolvedValue({ results: [] });
    const opening = openDrive(drive);
    await vi.waitFor(() => expect(find).toHaveBeenCalledTimes(3));
    expect(connect.addRemoteDrive).toHaveBeenCalledWith(
      ...[drive.address, drive.driveId],
    );
    expect(connect.openTarget).not.toHaveBeenCalled();
    // However Connect tells of it: only whether it is there counts.
    find.mockResolvedValue({ results: [{}] });
    await opening;
    expect(connect.openTarget).toHaveBeenCalledWith({ driveSlug: "drive-7" });
  });

  it("doesn't add one that is there, such as the one that is open", async () => {
    connect.getPHStore.mockReturnValue(withCopies);
    find.mockResolvedValue({ results: [{}] });
    await openDrive(drive);
    expect(connect.addRemoteDrive).not.toHaveBeenCalled();
    expect(connect.openTarget).toHaveBeenCalledWith({ driveSlug: "drive-7" });
  });

  it("only goes to it where Connect reads the Switchboard itself", async () => {
    connect.getPHStore.mockReturnValue({});
    await openDrive(drive);
    expect(connect.addRemoteDrive).not.toHaveBeenCalled();
    expect(connect.openTarget).toHaveBeenCalledWith({ driveSlug: "drive-7" });
  });

  it("stays where it is if the drive doesn't come", async () => {
    connect.getPHStore.mockReturnValue(withCopies);
    find.mockResolvedValue({ results: [] });
    connect.addRemoteDrive.mockRejectedValue(new Error("Timeout"));
    await expect(openDrive(drive)).rejects.toThrow("Timeout");
    expect(connect.openTarget).not.toHaveBeenCalled();
  });
});
