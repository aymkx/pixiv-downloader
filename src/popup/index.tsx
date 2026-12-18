import { render } from "preact";
import { useEffect, useState } from "preact/compat";
import {
  clearStoredIllusts,
  getIllustsInStore,
  registerChangeHookOfStore,
  sendMessage,
  setIllustPropertiesInStore,
  getTab,
  sendMessageToContentScript,
} from "../common/chrome";
import { basename, validateIllustUrl } from "../common/util";
import { ContentScriptEvent } from "../content-script/event";

const subfolderCheckboxId = "subfolders";

const checkboxId = (illustId: string) => `checkbox-${illustId}`;

export async function sendCurrentTabAs(event: ContentScriptEvent) {
  const tab = await getTab();
  if (tab.id && tab.url) {
    const url = new URL(tab.url);
    if (validateIllustUrl(url))
      sendMessageToContentScript(tab.id, event, {
        illustId: basename(url.pathname),
      });
    else console.info(`The page is not pixiv illust: ${tab.url}`);
  }
}

const List = () => {
  const [state, setState] = useState<
    ReturnType<typeof getIllustsInStore> extends Promise<infer R> ? R : never
  >({});

  useEffect(() => {
    let isMounted = true;
    getIllustsInStore().then((a) => isMounted && setState(a));
    const remove = registerChangeHookOfStore((s) => setState(s));

    return () => {
      isMounted = false;
      remove();
    };
  }, []);

  return (
    <ul id="list" class={["list-group"].join(" ")}>
      {Object.entries(state)
        .toSorted(([_, { _serial: a }], [__, { _serial: b }]) => a - b)
        .map(([illustId, { artworks, info, properties }]) => {
          return (
            <li class={["list-group-item"].join(" ")}>
              <input
                type="checkbox"
                id={checkboxId(illustId)}
                checked={!Boolean(properties.omit)}
                onChange={(e) =>
                  setIllustPropertiesInStore(illustId, {
                    omit: !e.currentTarget.checked,
                  })
                }
              />
              <a
                href={info.extraData?.meta.canonical}
                target="_blank"
                class="text-wrap"
              >{`${info.alt} (${illustId})`}</a>
            </li>
          );
        })}
    </ul>
  );
};

const SubfolderCheckbox = () => {
  const [subfolders, setSubfolders] = useState(true);
  chrome.storage.local
    .get<{ subfolders?: boolean }>()
    .then(({ subfolders: b }) => {
      if (b !== undefined && b !== subfolders) setSubfolders(b);
    });

  return (
    <div class="form-check">
      <input
        class="form-checkbox-input"
        type="checkbox"
        id={subfolderCheckboxId}
        checked={subfolders}
        onChange={(ev) =>
          chrome.storage.local.set({ subfolders: ev.currentTarget.checked })
        }
      />
      <label class="form-checkbox-label" for={subfolderCheckboxId}>
        Put artworks in subfolders
      </label>
    </div>
  );
};

const Buttons = () => {
  const [buttons, setButtons] = useState<
    ({ text: string; style: string } & (
      | { anchor?: false; onClick?: () => void }
      | { anchor: true; href: string; download: string }
    ))[]
  >([
    {
      text: "Add this artworks",
      style: "outline-primary",
      onClick: () => sendCurrentTabAs("add"),
    },
    {
      text: "Download",
      style: "primary",
      onClick: async () => {
        const illusts = await getIllustsInStore();
        if (Object.keys(illusts).length === 0) {
          sendCurrentTabAs("download");
        } else {
          const list = Object.entries(illusts)
            .filter(([_, v]) => !Boolean(v.properties.omit))
            .map(([k, v]) => ({
              illustId: k,
              title: v.info.title,
              artworksInfo: v.artworks,
            }));
          if (list.length > 0)
            sendMessage("transport:save", {
              illusts: list,
              subfolder: !!(
                (document.getElementById(subfolderCheckboxId) ?? {}) as {
                  checked?: boolean;
                }
              ).checked,
            });
          else alert("no illusts to be downloaded");
        }
      },
    },
    {
      text: "Clear",
      style: "outline-secondary",
      onClick: () => {
        navigator.storage.getDirectory().then(async (root) => {
          for await (const [name, handle] of root.entries())
            if (handle.kind === "file" && name.endsWith(".zip"))
              root.removeEntry(name);
        });
        clearStoredIllusts();
      },
    },
  ]);

  navigator.storage.getDirectory().then(async (root) => {
    const save = "Save downloaded";

    const handle = (await Array.fromAsync(root.entries()))
      .filter(([_, handle]) => handle.kind === "file")
      .pop()?.[1];

    if (handle === undefined || buttons.at(-1)?.text === save) return;
    const file = await (handle as FileSystemFileHandle).getFile();

    const url = URL.createObjectURL(file);
    setButtons([
      ...buttons,
      {
        text: save,
        style: "secondary",
        href: url,
        download: file.name,
        anchor: true,
      },
    ]);
    document.addEventListener("visibilitychange", () =>
      URL.revokeObjectURL(url),
    );
  });

  return (
    <div class="flex">
      {Object.entries(buttons).map(([_, v]) =>
        v.anchor ? (
          <a
            type="button"
            class={["btn", `btn-${v.style}`, "text-nowrap", "mx-1"].join(" ")}
            href={v.href}
            download={v.download}
          >
            {v.text}
          </a>
        ) : (
          <button
            type="button"
            class={["btn", `btn-${v.style}`, "text-nowrap", "mx-1"].join(" ")}
            onClick={v.onClick}
          >
            {v.text}
          </button>
        ),
      )}
    </div>
  );
};

const App = () => (
  <>
    <div class="my-1">
      <SubfolderCheckbox />
    </div>
    <div class="my-2">
      <List />
    </div>
    <Buttons />
  </>
);

document.addEventListener("DOMContentLoaded", () => {
  const root = document.getElementById("app")!;
  render(<App />, root);
});
