# Laisky landing site

The new `landing` site is selected through the existing `web.sites` host metadata system. The example settings map only the apex domain, leaving all existing chat, CV, default and task routes unchanged. Production ingress is **not** part of this change; do not change DNS, nginx or live services before the maintainer approves the preview.

## Directory and topology

- Source: VPS master `6c6b129c211dc184be1fb3282321dfb3892ae48e`, canonical B1/FS nginx server names and B1/FS/Home/dev Compose service names; one-time public HTTPS entry checks 2026-12-27 UTC. Status labels are observations, not live alerts.
- The 23 curated cards intentionally omit unverified development aliases (chat2, mcp2, draw2, blog-dev, gq-dev, utilities-test), duplicate redirects (utility and gq), operational/authentication-only infrastructure surfaces (logs, DERP, AWS XKS, PCCS), private projects, and independent domain names without confirmed public attribution.
- The topology is a conceptual illustration; it includes ingress, application tier, storage, persistence, development, runtime secret injection and observability. No private IP addresses, internal domains, ports, credentials or live infrastructure scans are included. Observability rollout coverage is explicitly not asserted as universal.
- The lazy-loaded local Three.js WebGL scene performs true volumetric rendering with orbital camera controls and zoom. Four host-role planets and eleven service-category moons revolve independently in inclined nested planes, with original low-resolution procedural Solar System-inspired surface maps. An aggregate inner Homelab and outer Hosted VPS asteroid belt names each conceptual boundary. Selected objects expose details; routes use animated spacecraft along curved paths, not observed network traffic. An accessible 2D node list and relationships panel is available on every device and is the small-screen default.
- Interaction design informed by [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (keyboard alternatives to dragging and labeled targets), [MDN responsive design](https://developer.mozilla.org/en-US/docs/Learn_web_development/Core/CSS_layout/Responsive_Design) (responsive CSS Grid and flexible typography), and [MDN reduced motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/%40media/prefers-reduced-motion). This is not a claim of formal accessibility certification.

## Preview

Use the normal pinned pnpm workflow in `web`; tests are in `src/pages/landing/landing.test.tsx`. The preview reuses Go Ramjet's actual web server and SPA registration with synthetic host-only settings and no background tasks. No production settings or credentials are needed. The local container must bind only the development Tailnet interface. Keep the branch local until review.

## Design review refinements

- Theme selector offers System (default), Light, and Dark. System follows live OS preference; explicit choices persist, including legacy Light/Dark values. Returning to System clears the override.
- The conceptual topology distinguishes the hosted VPS public HTTPS edge and hosted workloads from private homelab services and observability, using two named volumetric asteroid trust belts and conceptual private inter-zone routes. The 2D view groups nodes by trust zone. Delivery/secrets tooling is abstract and not assigned a physical host.

- Personal branding uses Laisky’s Matrix Universe, a short first-person introduction, and a restrained vision statement. Public GitHub profile and CV title verified the name and public bio (Go, Python, JavaScript, Linux, TEE); private employment and personal details were omitted.

## Interactive development

For design iteration, start the dedicated Vite configuration rather than the built image:

```sh
LANDING_PREVIEW_HOST=127.0.0.1 LANDING_PREVIEW_PORT=18727 pnpm exec vite --config vite.config.landing.ts
```

The config accepts loopback or a Tailnet IPv4 address only, requires the requested free port, forces the landing development profile, disables Sentry and application API proxies, and does not load environment files. It provides direct HMR without rebuilding/recreating the Go preview container. The production Go host metadata remains independent; do not use the development server for public hosting.

- Latest original visual direction: interactive neural filament canvas and volumetric Three.js orbits (inner Homelab core, outer Hosted VPS trust zone, public/delivery nodes outside). Selected node uses a scanner ring. Inspired by [CD PROJEKT RED's consistent visual language guidance](https://www.cdprojektred.com/en/blog/188/paths-and-possibilities-the-art-of-level-design-transcript-included), [its input design approach](https://www.cdprojektred.com/en/blog/150/new-console-new-rules-creating-cyberpunk-2077-for-nintendo-switch-2), [Adam Blumert’s motion-design portfolio](https://adamblumert.pl/work/cp2077) and [NASA’s Eyes interactive 3D orbit explorer](https://science.nasa.gov/eyes/). All illustrations are original Canvas/CSS/Three.js materials and geometry, not game or externally loaded assets. No real telemetry or physical orbital locations are implied.
- The header theme control is now a current-mode icon triggering a compact accessible radio menu (System, Light, Dark). All prior persistence/default/live preference behavior is maintained.

- The scene retains keyboard controls, 2D mobile/unsupported-WebGL fallback, explicit pause/play and operating-system reduced motion. Hover does not pause orbit. Hover highlights an individual body orbit, spacecraft route or aggregate named asteroid belt; click opens details and Escape clears the selection. Surface analogies include the traditional nine planetary worlds (Pluto is a dwarf planet) and recognizable moons; they are 256×128 procedural illustrations, not claims about physical location or actual telemetry.

- Laisky is symbolized by the central luminous Sun; Home is uniquely Earth-inspired, with other hosts and moons visually distinct. A sparse solar wind follows the existing animation/reduced-motion policy. Two optional Voyager mission Easter eggs sit beyond the outer belt using one scale for their rounded NASA heliocentric distances (172.8 and 144.8 AU, accessed 2026-12-27; [NASA vital signs](https://science.nasa.gov/specials/apps/voyager-vital-signs/table/)). These probes are not service endpoints, physical topology, or live location data.

- Golden, time-driven solar plasma and fine magnetic-loop sketches are original procedural geometry/materials inspired by [NASA SDO 171 and 304 angstrom imagery](https://science.nasa.gov/photojournal/comparing-wavelengths/) and [SDO outward plasma streams](https://science.nasa.gov/svs/the-m7-flare-of-october-2-2014-seen-from-sdo/). The sparse radial particle streaks traverse the conceptual diagram to beyond the outer belt and fade; no live observations or remote imagery are loaded.

- WebGL and the editorial cool graphite/steel-blue/paper palette track the same persisted System/Light/Dark preference immediately, including live OS changes. Night sides receive only modest ambient fill; the point light at the creator Sun supplies real position-dependent shading. The Focus control follows the selected moving body; wheel/touch cursor zoom, manual orbit/pan, close zoom and Reset remain available. A camera collision guard avoids entering the surface. The simplified body colors and dimensions are illustrative rather than astronomical measurements.

## Rendering and telemetry qualification

See [rendering and observability benchmark](bench/landing/README.md) for GPU-backed particle batching, close-up geometry preservation, actual baseline/candidate measurements and strict apex-only browser error/native trace correlation.
