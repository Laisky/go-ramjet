import { useState, useEffect, useRef } from 'react'
import {
  ArrowUpRight,
  ArrowDownRight,
  ArrowRight,
  BookOpen,
  Box,
  CircleUser,
  FileText,
  Globe,
  Grid2X2,
  HeartPulse,
  Image,
  LockKeyhole,
  MessageCircle,
  Network,
  Notebook,
  PenLine,
  Play,
  Search,
  Shield,
  Sparkles,
  Terminal,
  Wrench,
  Sun,
  Moon,
} from 'lucide-react'
import { sites, categories } from './data'
import { Topology } from './topology'
import './landing.css'

const icons = {
  pen: PenLine,
  book: BookOpen,
  user: CircleUser,
  spark: Sparkles,
  terminal: Terminal,
  nodes: Network,
  chat: MessageCircle,
  image: Image,
  file: FileText,
  note: Notebook,
  lock: LockKeyhole,
  play: Play,
  box: Box,
  pulse: HeartPulse,
  globe: Globe,
  shield: Shield,
  tool: Wrench,
  grid: Grid2X2,
}

/** LandingPage renders the personal site directory and infrastructure explorer. */
export function LandingPage() {
  const [category, setCategory] = useState<string>('All sites'),
    [query, setQuery] = useState('')
  const [light, setLight] = useState(() => {
    try {
      return localStorage.getItem('laisky-landing-theme') === 'light'
    } catch {
      return false
    }
  })
  const search = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.key === '/' &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault()
        search.current?.focus()
      }
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  }, [])
  const list = sites.filter(
    (s) =>
      (category === 'All sites' || s.category === category) &&
      [s.name, s.url, s.description, s.category]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <div className={'laisky-landing' + (light ? ' landing-light' : '')}>
      <a className="landing-skip" href="#directory">
        Skip to directory
      </a>
      <header className="landing-shell landing-header">
        <a className="landing-brand" href="#" aria-label="Laisky home">
          <span className="landing-mark">
            L<span>.</span>
          </span>
          <b>
            laisky<span>.com</span>
          </b>
        </a>
        <nav aria-label="Main navigation">
          <a href="#directory">Directory</a>
          <a href="#infrastructure">Infrastructure</a>
          <a
            href="https://github.com/Laisky"
            target="_blank"
            rel="noopener noreferrer"
          >
            GitHub ↗
          </a>
        </nav>
        <button
          className="landing-theme"
          aria-label="Toggle light and dark theme"
          aria-pressed={light}
          onClick={() => {
            setLight(!light)
            try {
              localStorage.setItem(
                'laisky-landing-theme',
                light ? 'dark' : 'light',
              )
            } catch {
              /* storage unavailable */
            }
          }}
        >
          {light ? <Moon size={19} /> : <Sun size={19} />}
        </button>
      </header>
      <main className="landing-shell">
        <section className="landing-hero">
          <div>
            <div className="landing-kicker">
              <span className="landing-dot" /> A personal internet
            </div>
            <h1>
              Built to be
              <br />
              <em>explored.</em>
            </h1>
            <p>
              My corner of the internet. Writing, experiments, developer tools,
              and the infrastructure that connects them.
            </p>
            <div className="landing-hero-actions">
              <a className="landing-primary" href="#directory">
                Explore the directory <ArrowDownRight size={18} />
              </a>
              <a className="landing-secondary" href="#infrastructure">
                See how it works <ArrowRight size={18} />
              </a>
            </div>
          </div>
          <div className="landing-art" aria-hidden="true">
            <svg viewBox="0 0 400 400">
              <defs>
                <radialGradient id="landingFade">
                  <stop stopColor="#78e9c6" stopOpacity=".32" />
                  <stop offset="1" stopColor="#78e9c6" stopOpacity="0" />
                </radialGradient>
              </defs>
              <circle cx="200" cy="200" r="154" fill="url(#landingFade)" />
              <g fill="none" stroke="currentColor">
                <circle cx="200" cy="200" r="76" />
                <circle cx="200" cy="200" r="115" strokeDasharray="2 8" />
                <circle cx="200" cy="200" r="149" />
                <ellipse
                  cx="200"
                  cy="200"
                  rx="149"
                  ry="57"
                  transform="rotate(38 200 200)"
                />
                <ellipse
                  cx="200"
                  cy="200"
                  rx="149"
                  ry="57"
                  transform="rotate(-38 200 200)"
                />
                <path d="M200 35v330M35 200h330" strokeDasharray="3 7" />
              </g>
              <g fill="#8be7c9">
                <circle cx="200" cy="51" r="5" />
                <circle cx="315" cy="200" r="5" />
                <circle cx="144" cy="249" r="5" />
                <circle cx="91" cy="302" r="5" />
                <circle cx="268" cy="141" r="5" />
              </g>
              <circle
                cx="200"
                cy="200"
                r="34"
                fill="#173b35"
                stroke="#8ae2c7"
                strokeWidth="1.5"
              />
              <text
                x="200"
                y="211"
                textAnchor="middle"
                fill="#e4f9f2"
                fontSize="32"
                fontWeight="650"
              >
                L.
              </text>
            </svg>
            <span>01 / CONSTELLATION</span>
          </div>
        </section>
        <section id="directory" className="landing-section">
          <div className="landing-kicker">01 / Directory</div>
          <div className="landing-section-head">
            <div>
              <h2>Find your next stop.</h2>
              <p>All the public-facing projects in one place.</p>
            </div>
            <span className="landing-count" aria-live="polite">
              {list.length} / {sites.length} sites
            </span>
          </div>
          <div className="landing-controls">
            <div
              className="landing-filters"
              role="group"
              aria-label="Filter category"
            >
              {categories.map((c) => (
                <button
                  key={c}
                  aria-pressed={c === category}
                  onClick={() => setCategory(c)}
                >
                  {c}
                </button>
              ))}
            </div>
            <label className="landing-search">
              <Search size={18} />
              <input
                ref={search}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                type="search"
                placeholder="Search sites"
                aria-label="Search sites"
              />
              <kbd>/</kbd>
            </label>
          </div>
          <div className="landing-site-grid">
            {list.map((s) => {
              const Icon = icons[s.icon as keyof typeof icons] ?? Grid2X2
              return (
                <a
                  key={s.url}
                  className="landing-card"
                  href={'https://' + s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <div className="landing-card-top">
                    <span className="landing-icon">
                      <Icon size={23} strokeWidth={1.7} />
                    </span>
                    <ArrowUpRight size={20} />
                  </div>
                  <span className="landing-card-category">{s.category}</span>
                  <h3>{s.name}</h3>
                  <p>{s.description}</p>
                  <div className="landing-card-bottom">
                    <span>{s.url.split('/')[0]}</span>
                    <small
                      className={
                        s.status === 'Reachable'
                          ? 'landing-status good'
                          : 'landing-status'
                      }
                    >
                      {s.status}
                    </small>
                  </div>
                </a>
              )
            })}
            {!list.length && (
              <p className="landing-empty">
                No matching sites. Try a different search or category.
              </p>
            )}
          </div>
          <p className="landing-fineprint">
            Availability reflects a one-time entry-point check on 27 Dec 2026
            UTC, not continuous health monitoring. Development aliases and
            operational/security endpoints are deliberately not promoted.
          </p>
        </section>
        <section id="infrastructure" className="landing-section">
          <div className="landing-kicker">02 / System map</div>
          <div className="landing-section-head">
            <div>
              <h2>Behind the scenes.</h2>
              <p>
                Explore the architecture behind the constellation. Select a node
                to learn what it does.
              </p>
            </div>
            <span className="landing-outline-badge">CONCEPTUAL TOPOLOGY</span>
          </div>
          <Topology />
          <p className="landing-fineprint">
            Conceptual view of the versioned VPS configuration and verified
            service roles, not a live network scanner. Addresses, credentials,
            internal endpoints, and sensitive topology details are omitted.
            Telemetry is being rolled out; coverage is not uniformly verified.
          </p>
        </section>
      </main>
      <footer className="landing-shell landing-footer">
        <div>
          <span className="landing-mark small">
            L<span>.</span>
          </span>{' '}
          Laisky · Made to connect.
        </div>
        <span>Independent projects / 2026</span>
        <a href="#">Back to top ↑</a>
      </footer>
    </div>
  )
}
