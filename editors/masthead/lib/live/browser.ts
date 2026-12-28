/** What only a browser can do, for the newsroom that doesn't know of one. */
import type { FilesOptions, Put } from "./files.js";
import type { Attention } from "./watch.js";

/** Whether somebody looks at this tab, and whether there is a connection. */
export const pageAttention: Attention = {
  isHidden: () => document.visibilityState === "hidden",
  subscribe(onBack, onOffline) {
    const look = () => {
      if (document.visibilityState === "visible") onBack();
    };
    document.addEventListener("visibilitychange", look);
    window.addEventListener("pageshow", look);
    window.addEventListener("focus", look);
    window.addEventListener("online", onBack);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", look);
      window.removeEventListener("pageshow", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("online", onBack);
      window.removeEventListener("offline", onOffline);
    };
  },
};

/** `fetch` can't say how much of a file has left. */
export const putFile: Put = (url, headers, file, onProgress, signal) =>
  new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    const stop = () => request.abort();
    const end = () => signal.removeEventListener("abort", stop);
    request.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = ({ loaded, total }) =>
      onProgress(total > 0 ? loaded / total : 0);
    request.onloadend = () => {
      end();
      // 0 is no answer at all.
      if (request.status > 0) resolve({ status: request.status });
      else reject(new Error("The file didn't go up"));
    };
    if (signal.aborted) return reject(new Error("The file didn't go up"));
    signal.addEventListener("abort", stop);
    request.send(file);
  });

/** What a browser knows of a file once it has looked into it. */
export const measureFile: FilesOptions["measure"] = async (file, kind) => {
  if (kind === "IMAGE") {
    const image = await createImageBitmap(file);
    const { width, height } = image;
    image.close();
    return { width, height };
  }
  const address = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const video = document.createElement("video");
      const timer = setTimeout(
        () => reject(new Error("It doesn't open")),
        20_000,
      );
      const end = () => {
        clearTimeout(timer);
        video.removeAttribute("src");
      };
      video.preload = "metadata";
      video.muted = true;
      video.onloadedmetadata = () => {
        const { videoWidth: width, videoHeight: height, duration } = video;
        end();
        resolve({
          ...(width > 0 && height > 0 ? { width, height } : {}),
          ...(Number.isFinite(duration) ? { seconds: duration } : {}),
        });
      };
      video.onerror = () => {
        end();
        reject(new Error("It doesn't open"));
      };
      video.src = address;
    });
  } finally {
    URL.revokeObjectURL(address);
  }
};
