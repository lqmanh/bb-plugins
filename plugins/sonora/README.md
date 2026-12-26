# Sonora

Show what [Sonora](https://sonorahq.org) is playing in BB.

Requires Sonora 0.50.0 or later.

## Thread backdrop

Settings → Plugins → Sonora → **Album art behind threads** draws the current
track's cover behind threads and the New thread screen. It is off by default.
The cover starts below the header fade and is strongest in the middle, fading
out before the composer.

## Now-playing banner

Settings → Plugins → Sonora → **Show what's playing above the prompt box**
shows a banner above a thread's prompt box while the agent works. It has a
spinning record, the track and time, a lava lamp in the cover's colors,
playback controls, and a seekable progress bar.

Radio stations (Sonora 0.52.0 or later) show a live line and the time listened
instead of the progress bar, and a stop button instead of pause.

The banner stops moving while the track is paused and hides when the turn ends.
It also shows above message boxes that send to several threads, such as Bulk
reply, while a selected thread works. It never appears on the New thread screen.

## Development

```sh
npm install
npm run check
```
