# YT Playlist Timer ⏱️

A Chrome extension that displays the total duration of YouTube playlists and shows real-time remaining watch time as you play through videos.

> Made by a college student for personal use. Free to use for personal and educational purposes!

## Features

- **Total Playlist Duration**: See how long the entire playlist will take to watch
- **Live Remaining Time**: Real-time countdown showing how much playlist time remains
- **Progress Tracking**: Visual progress bar indicating how much of the playlist you've watched
- **Accurate Calculations**: Automatically loads and caches video durations from YouTube's data
- **Draggable Widget**: Move the timer widget anywhere on your screen
- **Minimizable**: Collapse the widget to just an icon when needed
- **Playback Rate Support**: Accounts for playback speed adjustments

## Installation

### From Chrome Web Store
Coming soon...

### Manual Installation (Developer Mode)

1. Clone or download this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top-right corner)
4. Click **Load unpacked**
5. Select the project folder
6. The extension will appear in your Chrome extensions menu

## Usage

1. Navigate to any YouTube playlist
2. The timer widget will automatically appear in the bottom-right corner
3. Watch as it tracks your progress through the playlist
4. Drag the widget to reposition it
5. Click the close button (✕) to minimize it to just an icon
6. Scroll through the playlist to load more accurate duration data

## How It Works

The extension:
- Extracts video durations from YouTube's internal data structures
- Caches duration information to avoid re-fetching
- Calculates remaining time based on:
  - Total playlist duration
  - Currently watched time
  - Your playback rate setting
  - Current video progress

## Project Structure

```
yt-playlist-timer/
├── manifest.json          # Extension configuration
├── content.js             # Main extension logic
├── icons/                 # Extension icons
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── README.md              # This file
└── .gitignore             # Git ignore rules
```

## Technical Details

- **Manifest Version**: 3 (Latest Chrome Extension format)
- **Permissions**: 
  - `activeTab` - Access current tab
  - `scripting` - Inject content scripts
  - `host_permissions` - youtube.com access

## Known Limitations

- Only works on `www.youtube.com` playlists
- Requires JavaScript to be enabled
- Durations are estimates until videos are scrolled into view and loaded
- Some YouTube UI variations may not be detected

## Troubleshooting

**Timer not showing?**
- Ensure you're on a YouTube playlist page
- Refresh the page
- Check that the extension is enabled in Chrome

**Durations showing as "Loading"?**
- Scroll through the playlist sidebar to load more video data
- YouTube caches duration data locally, so scrolling helps load it

**Inaccurate calculations?**
- The more videos you scroll through, the more accurate the calculation
- The extension shows a loading percentage to indicate accuracy

## Contributing

Contributions are welcome! Feel free to submit issues and pull requests. This is a personal project, so community improvements are appreciated.

## License

Personal Use License - See LICENSE file for details. Free for personal and educational use, but commercial use requires permission.

## Changelog

### v1.0.0
- Initial release
- Basic playlist timer functionality
- Draggable widget with minimize option
- Progress tracking and visual indicators
