# LegalSense brand guide

The look is called **Council glow**: soft violet, coral and peach light on a
near white background, frosted cards, friendly reviewer faces. It should feel
playful and warm, never like a law firm and never like a generic dashboard.

The app reads its colours from [`tokens/tokens.css`](tokens/tokens.css). Change
a colour there, not in a component. [`tokens/tokens.json`](tokens/tokens.json)
holds the same values for other tools.

## Logo

| File | Use |
|---|---|
| [`logo/mark.svg`](logo/mark.svg) | The mark alone: tab icon, app icon, small spaces |
| [`logo/wordmark.svg`](logo/wordmark.svg) | Header and documents on light backgrounds |
| [`logo/wordmark-on-dark.svg`](logo/wordmark-on-dark.svg) | On the dark gradient or dark photos |

The mark is a contract page in the violet to coral gradient, with one clause
highlighted in yellow, the way a reviewer marks the line to change. The
wordmark is "Legal" in ink and "Sense" in the gradient, Plus Jakarta Sans 800.

Do:
- keep clear space around the mark of at least a quarter of its height
- use the mark alone below 24 px

Do not:
- recolour the page or the highlight, add a shadow or outline, or rotate it
- put provider logos (OpenAI, Anthropic, Google) next to it or in the UI

The link preview card (shown when a link is shared) is
[`social/link-preview-card.html`](social/link-preview-card.html), saved as a
1200 by 630 picture to `UI/AI Contract Risk Management UI/public/og-image.jpg`.

## Colour

| Name | Hex | Use |
|---|---|---|
| Violet | `#7C5CFF` | Links, active states, the first reviewer |
| Coral | `#FF6B8B` | Gradient end, the second reviewer |
| Peach | `#FFB36B` | Background glow |
| Ink | `#1A1530` | Text |
| Muted | `#5D5873` | Secondary text (passes 4.5:1 on Mist) |
| Mist | `#FBF9FF` | Page background |
| Line | `#E7E1F5` | Borders |
| Highlight | `#FFE27A` | The highlighted line in the mark |

Primary buttons use the violet to coral gradient with white text.

Risk colours are fixed and always come with a word, never colour alone:

| Level | Score | Colour | Thumb |
|---|---|---|---|
| High risk | 8 to 10 | `#D93A48` | down |
| Medium | 4 to 7.9 | `#B86E00` | sideways |
| Low, looks fine | 0 to 3.9 | `#178A5C` | up |
| Not covered | no clause type | `#6E6987` | none |

## Type

- **Plus Jakarta Sans** for everything: headings 800, labels 700, text 400 and 500.
- **JetBrains Mono** for scores, model names and keys.
- Both are self-hosted through `@fontsource`, because the site's security
  policy loads nothing from other sites.

## Characters

Each reviewer is a round face in its own colour, labelled with its provider
and model on two lines so long names never overlap. Moods follow what the
reviewer is doing:

| Mood | When |
|---|---|
| Thinking | reading a batch |
| Happy | its scores so far are low |
| Worried | it has scored something 8 or more |
| Talking | in the council round |

The judge is a deep violet face in a curled white court wig, holding a small
wooden gavel. It appears only when the council still disagrees. The wig and
the gavel reach a little past the face, so give it a couple of pixels of room.

Files are in [`characters/`](characters/): three reviewers in four moods, the
judge in three (thinking, talking, happy), and the three thumbs.

## Voice

Plain words, friendly and direct. Say what to push back on and the wording to
ask for. Short sentences. No legal jargon unless the clause uses it.

- Say "the reviewers disagree", not "inter-model variance".
- Say "push back on this", not "this provision may be suboptimal".
- Never promise legal advice. Every report says "Not legal advice".
- Tagline: *Contract review by an AI council.*

## Layout

- Cards: frosted glass (`--ls-glass`), 24 px corners, soft violet shadow.
- Pills and buttons: fully rounded.
- Three soft blobs of violet, coral and peach sit behind the page.
- Phone first: every screen works at 390 px wide; tap targets are at least 44 px.
