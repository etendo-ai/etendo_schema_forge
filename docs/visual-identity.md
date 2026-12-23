# Etendo AI visual identity

This document records the Etendo AI visual identity implementation from the 30 September 2026 handoff and the Confluence brand manual.

## Source decisions

- Blue replaces black as the primary interaction colour for buttons, links, checkboxes, radio buttons, loading indicators, and other interactive controls.
- The Navigation Rail uses the blue interaction token for active and hover states and the Etendo AI lime mark for its logo.
- The brand palette is exact: ink `#1B1A1F`, Etendo blue `#325CFF`, lime `#B8FA50`, and lavender `#B3A1FF`.
- Etendo is the corporate brand, `etendo.ai` is the SaaS product, and Agentic ERP is the category descriptor.
- Product AI states use the language and visual model `Propone`, `Ejecuta`, and `Completa`.
- Plus Jakarta Sans is used for headings.
- Inter remains the body and data font.
- Space Mono is available for widget headings and code-oriented labels.
- Phosphor Icons is the single product icon family (ETP-6155): Regular weight everywhere, Fill only in the Navigation Rail (and Bold on ValerIA's "new conversation" plus, which blurred at 16px). Brand marks (logo, isotype) stay as they are. See `docs/ui-customization.md` → *Icons*.

## Implementation boundary

The implementation is centralized in the app-shell semantic tokens in `tools/app-shell/src/index.css`, which keeps generated windows and per-window artifacts unchanged while making the identity survive pipeline regeneration. The official logo extracted from the supplied Dashboard reference is `tools/app-shell/public/logo-etendo-ai.png` and is used by the expanded and collapsed Navigation Rail, the company switcher (as the fallback: since ETP-6610 the switcher shows each company's own document logo, the `logoUrl` of `GET /sws/go/environments`, and falls back to this icon when a company has none or the image fails), and the ValerIA support chat icon (`ValerIATile.jsx`, consumed by `SupportChatWidget.jsx`, `ConversationView.jsx`, and `TicketList.jsx`).

The Navigation Rail keeps the Etendo brand fixed at the top in both states and shows the current company below it, never in its place ([Figma node 2260-28849](https://www.figma.com/design/6cMWBbmrAt65GwZCT5YIF1/Etendo-AI-2026?node-id=2260-28849), ETP-6610): expanded, the top row is the Etendo icon, the `etendo.ai` wordmark and the collapse button, and under it the company selector, one line with the company logo, name and chevron, opens the company switcher, whose rows show each company's plan; collapsed, the rail shows the Etendo icon, the expand button and the company logo, which opens the same switcher to the right.

The source references are the [Confluence brand manual](https://etendoproject.atlassian.net/wiki/spaces/PYPI/pages/5268111361/Manual+de+marca+Etendo+etendo.ai), its `ManualdeMarcaEtendoV4.pdf` attachment, the email screenshots, and the [Etendo AI Figma file](https://www.figma.com/design/6cMWBbmrAt65GwZCT5YIF1/Etendo-AI-2026?node-id=2205-36210).
