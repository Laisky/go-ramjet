const FONT_STYLE_ID = 'ramjet-cv-fonts'
const FONT_STYLESHEET =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;450;500;600;700&family=Newsreader:opsz,wght@6..72,400;6..72,600&display=swap'

/**
 * loadCvFonts enhances the mounted CV with its optional fonts. An unavailable
 * third-party stylesheet must not reject the application's dynamic CSS load.
 */
export function loadCvFonts(document: Document): void {
  if (document.getElementById(FONT_STYLE_ID)) return
  const link = document.createElement('link')
  link.id = FONT_STYLE_ID
  link.rel = 'stylesheet'
  link.media = 'print'
  link.href = FONT_STYLESHEET
  link.addEventListener(
    'load',
    () => {
      link.media = 'all'
    },
    { once: true },
  )
  document.head.append(link)
}
