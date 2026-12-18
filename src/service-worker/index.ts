import JSZip from "jszip";

import { IllustPages } from "../common/transport";
import { registerListener } from "../common/chrome";
import { basename, Semaphore } from "../common/util";
import { contextMenusProperties } from "../common/contextMenus";

const REQUEST_THROTTLING = 10;

function asyncReadAsDataURL(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onabort = reject;
    reader.onload = () =>
      typeof reader.result == "string" ? resolve(reader.result) : reject();

    reader.readAsDataURL(blob);
  });
}

async function downloadZip(zip: JSZip, filename: string) {
  const blob = await zip.generateAsync({ type: "blob" });
  if (blob.size < 1000 * 1000 * 400) {
    try {
      await chrome.downloads.download({
        url: await asyncReadAsDataURL(blob),
        filename,
      });
      return;
    } catch {
      console.log(blob);
    }
  }

  await navigator.storage
    .getDirectory()
    .then((root) => root.getFileHandle(filename, { create: true }))
    .then((handle) => handle.createWritable())
    .then((writable) => blob.stream().pipeTo(writable));

  console.log(`${filename} saved in OPFS`);
}

chrome.runtime.onInstalled.addListener(() => {
  Object.entries(contextMenusProperties).map(([k, v]) =>
    chrome.contextMenus.create({
      ...v,
      id: k,
      onclick: undefined,
    }),
  );
});

const namePattern = /^([0-9]+(?<!\W|_))(.*)_p([0-9]+)(\.\w+)$/;

registerListener(
  "transport:download",
  async (payload) => {
    const { illustId, json } = payload;
    const parseResult = IllustPages.decode(json);
    if (parseResult._tag === "Left" || parseResult.right.error) {
      return;
    }
    const zip = new JSZip();

    const numWidth = String(parseResult.right.body.length - 1).length;

    await Promise.all(
      parseResult.right.body.map(async ({ urls }) => {
        const url = new URL(urls.original);
        const resp = await fetch(url);
        let name = basename(url.pathname);
        const m = namePattern.exec(name);
        if (m) name = `${m[1]}${m[2]}_p${m[3].padStart(numWidth, "0")}${m[4]}`;

        if (resp.status === 200) zip.file(name, await resp.blob());
        else throw new Error("download failed");
      }),
    );

    await downloadZip(zip, `${illustId}.zip`);
  },
  (sender) => sender.tab !== undefined,
);

registerListener("transport:save", async ({ illusts, ...options }) => {
  const localNow = new Date(
    Date.now() - new Date().getTimezoneOffset() * 60 * 1000,
  );
  (JSZip as unknown as { defaults: { date: Date } }).defaults.date = localNow;
  const zip = new JSZip();
  const semaphore = new Semaphore(REQUEST_THROTTLING);
  await Promise.all(
    illusts.flatMap(({ illustId, title, artworksInfo }) => {
      const numWidth = String(artworksInfo.length - 1).length;

      return artworksInfo.map(async ({ urls }) => {
        const url = new URL(urls.original);
        const token = await semaphore.acquire();
        const resp = await fetch(url).finally(() => token.release());
        if (resp.status === 200) {
          let name = basename(url.pathname);
          const m = namePattern.exec(name);
          if (m)
            name = `${m[1]}${m[2]}_p${m[3].padStart(numWidth, "0")}${m[4]}`;

          zip.file(
            options.subfolder
              ? [`${illustId}_${title.replaceAll("[ /!:]", "_")}`, name].join(
                  "/",
                )
              : name,
            await resp.blob(),
          );
        } else throw new Error(`download image failed: ${urls.original}`);
      });
    }),
  );

  await downloadZip(zip, "out.zip");
});

Object.entries(contextMenusProperties).map(([k, v]) => {
  if (v.onclick) {
    const onclick = v.onclick;
    chrome.contextMenus.onClicked.addListener((info, tab) => {
      if (info.menuItemId === k && tab) onclick(info, tab);
    });
  }
});
