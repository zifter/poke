## ADDED Requirements

### Requirement: Speeding up local parsing does not change the result

Local parsing speedups (JS, WASM SIMD, Web Worker) SHALL produce the same frames, nearest cards and distances
as parsing without them. WASM SIMD and the Web Worker SHALL be on by default and SHALL silently fall back to the old path
(JS, main thread) if the browser does not support them or they fail. Pixels in the worker SHALL NOT be stored.

#### Scenario: By default

- **WHEN** the user photographs a binder page in a modern browser
- **THEN** parsing runs in a Web Worker with index search on WASM SIMD, and the interface does not freeze
- **AND** the review screen shows the same cards as with `?recog=js`

#### Scenario: A browser without WASM SIMD or OffscreenCanvas

- **WHEN** the browser does not support WASM SIMD (or the CSP forbids compilation), a module worker or OffscreenCanvas
- **THEN** the unavailable part is replaced by the old path (JS, main thread) with no error for the user
- **AND** the result is the same

#### Scenario: A Gemini answer while parsing in the worker

- **WHEN** a Gemini answer with card frames arrives
- **THEN** the frames are matched with the catalog using the same pixels in the worker, after which the pixels are released

#### Scenario: Debugging

- **WHEN** the app is opened with `?recog=js`
- **THEN** on this device parsing runs in JS on the main thread until it is opened with `?recog=default`
