import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const appOrigin = "http://127.0.0.1:9226";

async function waitFor(check, message) {
  const deadline = Date.now() + 60_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const match = await check();
      if (match) return match;
    } catch (error) {
      lastError = error;
    }
    await delay(500);
  }
  throw new Error(message, { cause: lastError });
}

const target = await waitFor(async () => {
  const response = await fetch(appOrigin + "/json/list", {
    signal: AbortSignal.timeout(1500),
  });
  const targets = await response.json();
  return targets.find(
    (item) => item.webSocketDebuggerUrl && item.url.includes("tauri.localhost"),
  );
}, "The installed app did not expose its test WebView.");

const socket = new WebSocket(target.webSocketDebuggerUrl);
try {
  await Promise.race([
    new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
    }),
    delay(10_000).then(() => {
      throw new Error("Could not connect to the test WebView.");
    }),
  ]);

  let sequence = 0;
  function evaluate(expression) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => {
        socket.removeEventListener("message", receive);
        reject(new Error("The test WebView stopped responding."));
      }, 3000);
      function receive(event) {
        const message = JSON.parse(event.data);
        if (message.id !== id) return;
        clearTimeout(timeout);
        socket.removeEventListener("message", receive);
        if (message.error || message.result?.exceptionDetails) {
          reject(new Error("Could not inspect the test WebView."));
        } else {
          resolve(message.result?.result.value);
        }
      }
      socket.addEventListener("message", receive);
      socket.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, returnByValue: true },
        }),
      );
    });
  }

  await waitFor(
    () =>
      evaluate(`document.querySelector("h1")?.textContent === "Deadlock"
    && [...document.images].some(image => image.alt === "Standard Gray Hero Select" && image.naturalWidth > 0)`),
    "The installed app did not load the live Deadlock catalog.",
  );

  const deepLink =
    "themodpit://install?game=deadlock&listing=gray-fullbuster-as-kelvin-74d97079&release=v1.0.0&artifact=power-of-ice-gray";
  const openLink = spawnSync("powershell.exe", [
    "-NoProfile",
    "-Command",
    "Start-Process '" + deepLink + "'",
  ]);
  if (openLink.status !== 0)
    throw new Error("Windows could not open the manager install link.");

  await waitFor(
    () =>
      evaluate(`new URL(location.href).searchParams.get("artifact") === "power-of-ice-gray"
    && document.querySelector("h2")?.textContent === "Gray Fullbuster as Kelvin"
    && [...document.querySelectorAll('[role="combobox"]')].some(control => control.textContent === "Power of Ice Gray")`),
    "The Windows install link did not select Power of Ice Gray.",
  );
  await evaluate(
    `document.querySelector('[data-sidebar="sidebar"] a[href="/my-mods"]')?.click()`,
  );
  await waitFor(
    () =>
      evaluate(`location.pathname === "/my-mods"
      && !!document.querySelector('[data-titlebar="true"]')
      && !!document.querySelector('[data-sidebar="sidebar"]')`),
    "My Mods did not open within the existing workspace.",
  );
  process.stdout.write(
    "Windows installer opened the live catalog and selected the linked Gray edition.\n",
  );
} finally {
  socket.close();
}
