# Design

## Context

One Worker serves the PWA and Google OAuth on `workers.dev`. The Google account links devices to the personal spreadsheet.

## Goals / Non-Goals

Connect an address on `zifter.dev` to the same installation and keep the ability to open the old address to access local edits.

## Decisions

- Explicitly keep `workers_dev` and add a Cloudflare Custom Domain through the Worker configuration.
- Allow OAuth on two exact addresses. The start and completion of sign-in are tied to one redirect URI.
- The old and new addresses use one Worker and one account store. The guest catalog and updates work as before.

## Risks / Trade-offs

The browser separates IndexedDB and sessions by origin. For the cloud collection on the new address the user needs to sign in to the same Google account. The guest database can be synced on the old address before moving.
