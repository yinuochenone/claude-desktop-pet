# Claudia: a tiny desktop pet for Claude

Claudia is a small pixel pet that lives on your Mac desktop (and now on Windows, in beta: [see below](#windows-beta)). It runs on your Claude usage and keeps you company while you work, with modes for focus, play and co-working.

> **Presentation:** [Claudia in 7 slides →](https://claude.ai/artifact/B3Pp7Z27KBNjXBD1XsCa2v)

![The pet waking up, coming when called, playing hide and seek, eating a file and focusing beside you](docs/preview.gif)


https://github.com/user-attachments/assets/c559439e-831b-4089-9177-d3c4002fcd10

New in 1.4: [watch the trailer](https://github.com/yinuochenone/claudia/releases/download/v1.4.1/claudia-trailer.mp4) (1 minute, download). Hold the pet, drag to a slice, let go. (Before 1.4.1 it was called Claude Usage.)

## Install on a Mac (1 minute)

Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/yinuochenone/claudia/main/install.sh | bash
```

Then look for **✦** in your menu bar. Your pet is asleep in its bed in a corner of the screen.

**You need:** macOS 13 or newer (Apple Silicon or Intel). To see your usage numbers, you also need [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in. The pet works without it, but it won't know how much usage you have left.

<details>
<summary>Other ways to install</summary>

**Download the app**

1. Download `Claudia.zip` from [Releases](https://github.com/yinuochenone/claudia/releases/latest).
2. Unzip it and drag **Claudia** into Applications.
3. Open it. macOS says it can't check the app for malware, because the app isn't notarized by Apple.
4. Go to **System Settings → Privacy & Security**, scroll down, and click **Open Anyway**.

**Build from source** (needs Apple's command line tools: `xcode-select --install`)

```bash
git clone https://github.com/yinuochenone/claudia.git
cd claudia
./build.sh
```

</details>

## What it does

| | |
|---|---|
| **Sleeps in a tiny bed** | Move your mouse and it wakes up. It stays up while you're around, and goes back to bed a few minutes after you stop. |
| **Comes when called** | Press **⌃⌥P**. |
| **Explores** | It walks along windows, peeks into folders you open, and hops along your Dock. |
| **Plays hide and seek** | It hides behind windows. Hover over its hiding spot to find it. |
| **Hold it** | Press and hold it for half a second: a pie menu pops up round its head, like Blender's. Drag toward a slice and let go to pick it (or let go on the pet, then click one). The rim shows how much Claude usage you have left. A quick click gets hearts. |
| **Shake it** | Pick it up and shake. Gently. |
| **Eats your trash** | Drag a file onto it. It opens wide and eats it. The file goes to the Trash, never deleted. |
| **Runs on your usage** | The less Claude usage you have left, the sleepier it gets. |
| **Focus mode** | 60 minutes at its desk beside you. Then it stands up and stretches with you for a 5-minute break, and you both go back to work. (**⌃⌥F** starts a quick 25-minute session.) |
| **Play mode** | "Catch me": a 20-second mini game. It hops around; tap it as many times as you can. |
| **Co-work mode** | A body double. It works at its desk beside you, and if you drift away for a while it checks in: "still with me?" |
| **Notices you** | It naps when you step away, greets you when you're back, says good morning, and reminds you to sleep after 11pm. |

**Menu bar ✦:** focus sessions, demo timing (modes run in seconds instead of minutes, for showing it off), call or hide the pet (**⌃⌥H**), theme, opacity, always on top, ghost mode (click-through), and Quit.

## Permissions it may ask for

- **Finder:** to find folders on your desktop to hide behind, and to move files it eats to the Trash.
- **Keychain:** to read Claude Code's login so it can fetch your usage. If macOS asks, click **Always Allow**.
- **Accessibility (optional):** so it can hop on your exact Dock icons.

## Privacy

- Your Claude login is only ever sent to `api.anthropic.com`, to fetch your usage limits.
- It reads token counts from Claude Code's local history (`~/.claude/projects`) on your Mac. That never leaves your Mac.
- It notes which app is in front every few seconds and keeps only the last 20 minutes, in memory. That never leaves your Mac either.
- No analytics, no tracking, no other servers.

## Uninstall

Click **✦ → Quit**, then drag **Claudia** from `~/Applications` to the Trash.

## Windows (beta)

Claudia also runs on Windows 10 and 11 (x64 and ARM). This is a first beta: it has passed its scripted tests but hasn't been tried on a real Windows PC yet, so please [open an issue](https://github.com/yinuochenone/claudia/issues) if something looks off.

1. From the [Windows beta release](https://github.com/yinuochenone/claudia/releases/tag/windows-v1.4.1-beta.1), download `Claudia-Setup-…-x64.exe` (or `…-arm64.exe` on an ARM PC).
2. Open it. Windows SmartScreen says it protected your PC, because the app isn't signed. Click **More info → Run anyway**.
3. It installs for your user only (no admin needed), adds Start menu and desktop shortcuts, and starts. Your pet is asleep in its bed above the bottom-right of the taskbar, and its menu is the pet icon in the tray (by the clock; it may be under the **^**).

Prefer no installer? Download `Claudia-…-win-x64.zip` instead, unzip it anywhere and run `Claudia.exe`.

To see your usage numbers you need [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in on Windows (`claude auth login`). Claudia reads its login from `%USERPROFILE%\.claude\.credentials.json`.

**What's the same:** the bed and naps, walking along the taskbar and the tops of your windows (it rides a window you drag and falls when it closes), picking it up and shaking it, press and hold for the pie menu with the usage rim, the focus, play and co-work modes, greetings, and themes, opacity, always on top and ghost mode. The tray menu also has **Open at Login**. Shortcuts are **Ctrl+Alt+P** (call), **Ctrl+Alt+H** (hide) and **Ctrl+Alt+F** (quick focus).

**Left out on Windows, for now:**

- Eating files dragged onto it. Saved for a later version.
- Hiding behind windows and desktop folders, and hide and seek: Windows can't cut the pet out where a window covers it, so if a window covers its spot it hops down instead.
- Hopping along the Dock: there's no Dock. It walks on the taskbar instead.
- Gear and moods that depend on which app is in front (headphones, glasses, quiet during calls).

To uninstall, quit from the tray menu, then remove **Claudia** in **Settings → Apps**.

**Build it yourself** (needs Node.js 20 or newer; works on a Mac or Linux too, no Wine needed):

```bash
cd windows
npm install
npm start        # run it
npm run dist     # installers and zips in windows/dist
```

---

A fan project. Not affiliated with or endorsed by Anthropic.
