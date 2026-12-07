import { CommandPalette } from "./CommandPalette";
import { GlobalSignals } from "./signals";
import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./style.css";
import { Provider, useDesk, Field, Sheet, State } from "./core";
import { Device } from "./screens/Device";
import { Icon } from "./brand/Icon";
import { XorrWordmark } from "./brand/XorrMark";
const screens = [
  "Device",
  "Abilities",
  "Connect",
  "Agent",
  "Autopilot",
  "Markets",
  "Long tail",
  "Activity",
];
function App() {
  const { api, setToken, token, online, run, notify } = useDesk();
  const [page, setPage] = useState(
      location.hash.slice(1).split("?")[0] || "device",
    ),
    [auth, setAuth] = useState(false),
    [extra, setExtra] = useState(null);
  useEffect(() => {
    const fn = () => {
      setPage(location.hash.slice(1).split("?")[0] || "device");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);
  useEffect(() => {
    let active = true;
    const names = {
      abilities: "Abilities",
      connect: "Connect",
      agent: "Agent",
      autopilot: "Autopilot",
      markets: "Markets",
      longtail: "LongTail",
      activity: "Activity",
    };
    if (!names[page]) {
      setExtra(null);
      return;
    }
    setExtra(null);
    import(`./screens/${names[page]}.jsx`)
      .then((m) => {
        if (active) setExtra(() => m[names[page]]);
      })
      .catch(() => {
        if (active) setExtra(null);
      });
    return () => {
      active = false;
    };
  }, [page]);
  const Screen = page === "device" ? Device : extra;
  return (
    <>
      <a
        className="skip"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.querySelector("#main").focus();
        }}
      >
        Skip to workspace
      </a>
      <header className="app-header">
        <a className="wordmark" href="#device">
          <XorrWordmark />
          <span>Desktop</span>
        </a>
        <nav aria-label="Main navigation">
          {screens.map((s, i) => (
            <a
              key={s}
              href={"#" + s.toLowerCase().replace(/\s+/g, "")}
              aria-current={page === s.toLowerCase().replace(/\s+/g, "") ? "page" : undefined}
            >
              <Icon
                name={
                  ["users", "bolt", "wave", "repeat", "shieldCheck", "trendingUp", "percent", "receipt"][
                    i
                  ]
                }
              />
              <span>{s}</span>
            </a>
          ))}
        </nav>
        <div className="header-tools">
          <button
            id="palette-trigger"
            onClick={() => window.dispatchEvent(new Event("open-palette"))}
          >
            ⌘ K
          </button>
          <button
            onClick={() => setAuth(true)}
            className={"connection " + (online ? "live" : "")}
          >
            {online ? "Desk online" : "Connect desk"}
          </button>
        </div>
      </header>
      <CommandPalette />
      <GlobalSignals />
      <main id="main" tabIndex={-1}>
        {Screen ? (
          <Screen />
        ) : (
          <section className="page">
            <h1>
              {screens.find((s) => s.toLowerCase().replace(/\s+/g, "") === page) || "Workspace"}
            </h1>
            <State state={{ loading: true }} />
          </section>
        )}
      </main>
      <footer className="app-footer">
        <a href="https://xorr.finance" target="_blank" rel="noreferrer">
          A product of xorr.finance <Icon name="arrowUpRight" />
        </a>
        <span>Phone signing by default</span>
        <a href={"/v1" + (token ? "?token=" + encodeURIComponent(token) : "")}>
          v1 desk
        </a>
        <a
          href={
            "/classic" + (token ? "?token=" + encodeURIComponent(token) : "")
          }
        >
          Classic
        </a>
        <button
          onClick={() =>
            run(async () => {
              await api("/panic", {});
              notify("All trading disarmed");
            })
          }
        >
          Disarm all
        </button>
      </footer>
      {auth && (
        <Sheet title="Connect your desk" onClose={() => setAuth(false)}>
          <p>
            Use the pad token configured on this machine. It stays in memory for
            this window.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const v = new FormData(e.currentTarget).get("token");
              run(async () => {
                const r = await fetch("/signals", {
                  headers: { authorization: "Bearer " + v },
                });
                if (!r.ok) throw Error("Setup required: valid pad token");
                setToken(v);
                setAuth(false);
              });
            }}
          >
            <Field label="Pad token">
              <input name="token" type="password" autoComplete="off" required />
            </Field>
            <button className="primary">
              Connect desk <Icon name="arrowUpRight" />
            </button>
          </form>
        </Sheet>
      )}
    </>
  );
}
// The XOR demo (#guest?g=<pass>) renders on its own: no desk navigation, no pad token.
if (location.hash.startsWith("#guest")) {
  import("./screens/Guest.jsx").then(({ Guest }) => createRoot(document.getElementById("root")).render(<Guest />));
} else {
  createRoot(document.getElementById("root")).render(
    <Provider>
      <App />
    </Provider>,
  );
}
