## ADDED Requirements

### Requirement: One-time intro on the first launch on a phone

On the first launch of the app on a phone (coarse pointer, narrow viewport) the app SHALL show a short intro (about 2–2.5 s) of
a 3D ball built from its logo opening, as an overlay above the app that is booting underneath. It SHALL play at most once per device: a
localStorage flag is set before playing, and when storage is unavailable it MUST NOT play. Tapping anywhere SHALL skip it.

#### Scenario: First launch

- **WHEN** a new user opens the app on a phone for the first time
- **THEN** the ball drops in and bounces, its button lights up, the halves split open with a burst of light and sparkles, and the
  view flies into the light, which dissolves into the app that has loaded underneath

#### Scenario: Second launch

- **WHEN** the same user opens the app again
- **THEN** no intro is shown

#### Scenario: Skip

- **WHEN** the user taps during the intro
- **THEN** the overlay fades out at once

### Requirement: Never in the way

The intro MUST NOT play on desktop or wide screens, for users who already used the app on the device (the page is controlled by
the service worker), on deep links (back from the Drive sign-in, after moving from the old address, with a hash) or on the view
page. It MUST NOT delay data loading, MUST animate only composite properties, and MUST leave no layout shift when removed.

#### Scenario: Existing user after an update

- **WHEN** a user who installed an earlier version opens the updated app on a phone
- **THEN** no intro is shown and the flag is set so it never plays later

#### Scenario: Shared link on desktop

- **WHEN** someone opens a shared collection link on a desktop
- **THEN** no intro is shown

### Requirement: Renderer and fallback

The intro SHALL render the ball with WebGL off the main thread where possible and only on capable devices. When WebGL is
unavailable, the first frame is late, or the first frames are too slow, it SHALL play a CSS 3D version instead. Neither path MAY
add a library download.

#### Scenario: A weak phone

- **WHEN** a new user opens the app on a phone whose first WebGL frames take more than 24 ms each
- **THEN** the CSS 3D version plays and the overlay is still gone within about 2.5 s

### Requirement: Reduced motion and themes

With `prefers-reduced-motion: reduce` the intro SHALL be a still ball and a short fade (about 0.5 s). Its colors SHALL come from
the theme tokens in both light and dark themes.

#### Scenario: Reduced motion

- **WHEN** a new user with reduced motion opens the app on a phone
- **THEN** the overlay fades out quickly without moving parts
