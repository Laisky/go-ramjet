# Laisky landing site

The new `landing` site is selected through the existing `web.sites` host metadata system. The example settings map only the apex domain, leaving all existing chat, CV, default and task routes unchanged. Production ingress is **not** part of this change; do not change DNS, nginx or live services before the maintainer approves the preview.

## Directory and topology

- Source: VPS master `6c6b129c211dc184be1fb3282321dfb3892ae48e`, canonical B1/FS nginx server names and B1/FS/Home/dev Compose service names; one-time public HTTPS entry checks 2026-12-27 UTC. Status labels are observations, not live alerts.
- The 23 curated cards intentionally omit unverified development aliases (chat2, mcp2, draw2, blog-dev, gq-dev, utilities-test), duplicate redirects (utility and gq), operational/authentication-only infrastructure surfaces (logs, DERP, AWS XKS, PCCS), private projects, and independent domain names without confirmed public attribution.
- The topology is a conceptual illustration; it includes ingress, application tier, storage, persistence, development, runtime secret injection and observability. No private IP addresses, internal domains, ports, credentials or live infrastructure scans are included. Observability rollout coverage is explicitly not asserted as universal.
- The SVG scene performs real perspective projection of XYZ coordinates, depth ordering, orbital camera controls and zoom without requiring WebGL or adding a graphics dependency. An accessible 2D node list and relationships panel is available on every device and is the small-screen default.
- Interaction design informed by [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (keyboard alternatives to dragging and labeled targets), [MDN responsive design](https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design) (responsive CSS Grid and flexible typography), and [MDN reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion). This is not a claim of formal accessibility certification.

## Preview

Use the normal pinned pnpm workflow in `web`; tests are in `src/pages/landing/landing.test.tsx`. The preview reuses Go Ramjet's actual web server and SPA registration with synthetic host-only settings and no background tasks. No production settings or credentials are needed. The local container must bind only the development Tailnet interface. Keep the branch local until review.
