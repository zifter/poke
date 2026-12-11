## ADDED Requirements

### Requirement: Light and dark theme

The colors of the app and the public pages (landing pages, "For rights holders", `/about`, `/shared`) SHALL be defined
by `web/theme.css` tokens with a light and a dark palette. Without a user choice the theme SHALL follow the system
(`prefers-color-scheme`). Text SHALL have at least WCAG AA contrast in both themes. Card images SHALL NOT change.

#### Scenario: System dark theme

- **WHEN** the system has the dark theme on and the user has not chosen a theme
- **THEN** the app and the public pages are shown in the dark palette, and the status bar is dark

#### Scenario: Places dark in any theme

- **WHEN** the camera, the full-screen image viewer or binder pages are open
- **THEN** they are dark in both themes, as before

### Requirement: Choosing the theme

Settings SHALL offer "Auto", "Light", "Dark". The choice SHALL apply immediately, without a reload,
be stored in `localStorage.theme` and go to the shared settings as an optional `theme` field. Shared settings
without the `theme` field SHALL NOT change the choice on the device.

#### Scenario: Dark over a light system

- **WHEN** the user chooses "Dark" while the system is light
- **THEN** the interface turns dark right away, and the choice is saved and applies on landing pages of the same address

#### Scenario: A choice from another device

- **WHEN** a sync brings shared settings with `theme: "dark"`
- **THEN** the device switches to the dark theme

### Requirement: The theme before the first paint

Each themed page SHALL set the chosen theme with an inline script in `<head>` before the styles, so that the first frame
is in the right theme. The script hash SHALL be in the CSP. The page SHALL declare `color-scheme` and `meta theme-color`
for the light and dark themes.

#### Scenario: No flash

- **WHEN** a user with "Dark" chosen opens the app while the system is light
- **THEN** the very first frame is dark, without an intermediate light render
