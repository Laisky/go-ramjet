import { useState, useEffect, useRef, Fragment } from 'react'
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
} from 'lucide-react'
import { sites, categories } from './data'
import { Topology } from './topology'
import { useLandingTheme } from './theme'
import { LandingThemeMenu } from './theme-menu'
import { NeuralInterface } from './neural-interface'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-500.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource/ibm-plex-sans/latin-700.css'
import './landing.css'
import './interface.css'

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
  const { mode, light, selectMode } = useLandingTheme()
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
        <LandingThemeMenu mode={mode} onChange={selectMode} />
      </header>
      <main className="landing-shell">
        <section className="landing-hero">
          <div className="landing-ambient" aria-hidden="true">
            <div className="landing-ambient-grid" />
            <span className="landing-data-pulse pulse-one" />
            <span className="landing-data-pulse pulse-two" />
            <span className="landing-data-pulse pulse-three" />
          </div>
          <div>
            <div className="landing-kicker">
              <span className="landing-dot" /> Laisky’s Matrix Universe
            </div>
            <h1>
              Hi, I’m Laisky.
              <br />
              <em>Always building.</em>
            </h1>
            <p>
              Software engineer and open-source builder. I work with Go, Python,
              JavaScript, Linux, and trusted computing.
            </p>
            <p className="landing-vision">
              I care about making useful software safer, simpler, and easier to
              share. This is where I keep the things I build and learn.
            </p>
            <div className="landing-hero-actions">
              <a className="landing-primary" href="#directory">
                Explore my projects <ArrowDownRight size={18} />
              </a>
              <a className="landing-secondary" href="#infrastructure">
                See how they connect <ArrowRight size={18} />
              </a>
            </div>
          </div>
          <NeuralInterface
            onExplore={(next) => {
              setCategory(next)
              setQuery('')
              document.getElementById('landing-directory-title')?.focus()
            }}
          />
        </section>
        <section id="directory" className="landing-section">
          <div className="landing-section-head">
            <div>
              <h2 id="landing-directory-title" tabIndex={-1}>
                My projects & tools.
              </h2>
              <p>
                My writing, projects, tools, and the places where they live.
              </p>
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
            {categories.slice(1).map((group) => {
              const groupSites = list.filter((site) => site.category === group)
              if (!groupSites.length) return null
              return (
                <Fragment key={group}>
                  <div className="landing-group-heading">
                    <h3>{group}</h3>
                    <span>{groupSites.length} sites</span>
                  </div>
                  {groupSites.map((s) => {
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

                        <h4>{s.name}</h4>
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
                </Fragment>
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
          <div className="landing-section-head">
            <div>
              <h2>Behind the scenes.</h2>
              <p>
                Explore the hosts and their service moons. Select a planet or
                satellite to see its role.
              </p>
            </div>
            <span className="landing-outline-badge">CONCEPTUAL TOPOLOGY</span>
          </div>
          <Topology light={light} />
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
          Laisky Cai · Made to connect.
        </div>
        <span>Independent projects / 2026</span>
        <a href="#">Back to top ↑</a>
      </footer>
    </div>
  )
}
