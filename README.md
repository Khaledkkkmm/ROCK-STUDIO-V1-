# ROCK STUDIO V1

Arabic-first Electron screen recorder for Windows, with an RTL interface, a device-information scan, local WebM recordings, and background F9/F8 shortcuts.

## Run

Install Node.js, then run:

```sh
npm install
npm start
```

The app saves recordings under `Videos/ROCK STUDIO V1`. Use F9 to start or pause and F8 to stop and save. Resolution and frame-rate settings are capture targets: the display, operating system, and hardware determine the actual result. System loopback audio is supported on Windows and macOS; microphone capture is separate and can be mixed with system audio.

## Build a Windows installer

On Windows, run `npm install` and then `npm run dist:win`. The installer is written to `release/ROCK-STUDIO-V1-Setup-1.0.0.exe`.