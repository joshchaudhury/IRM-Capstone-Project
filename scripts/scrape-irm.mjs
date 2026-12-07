// Scrapes the public BITdegree IRM program pages into a local knowledge base
// that the chatbot answers from. Run with: npm run scrape
//
// Sections mirror the site's header navigation:
//   Overview · Program Details · Careers · Admissions · Schedule · Courses (+ Contact)

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = 'https://bitdegree.ca/'
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../src/data/irmKnowledge.json')

const SECTIONS = [
  { id: 'overview', label: 'Overview', path: 'index.php?Program=IRM' },
  { id: 'details', label: 'Program Details', path: 'index.php?Program=IRM&Section=Details' },
  { id: 'careers', label: 'Careers', path: 'index.php?Program=IRM&Section=Careers' },
  { id: 'admissions', label: 'Admissions', path: 'index.php?Program=IRM&Section=Admissions' },
  { id: 'courses', label: 'Course List', path: 'index.php?Program=IRM&Section=Courses&Page=List', parse: 'courseList' },
  { id: 'outlines', label: 'Course Outlines', path: 'index.php?Program=IRM&Section=Courses&Page=Course%20Outlines' },
  { id: 'contact', label: 'Contact', path: 'index.php?Program=BIT&Section=Contact', filter: 'contact' },
]

const SCHEDULE_PAGES = [1, 2, 3, 4].map((year) => ({
  year,
  url: `${BASE}index.php?Program=IRM&Section=Schedule&Page=Year${year}`,
}))

const PROGRESSION_PDF = `${BASE}pdf/IRM_Progression_Current.pdf`

// ---------- HTML helpers (the site is simple, server-rendered markup) ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', dagger: '†', times: '×', hellip: '…', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—' }

const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)

const clean = (s) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/`/g, '’').replace(/\s+/g, ' ').trim()

const mainOf = (html) => {
  const match = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)
  return (match ? match[1] : html)
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
}

// Turn markup into lines, keeping list items as bullets and headings marked.
const toLines = (html) =>
  html
    .replace(/<(h[1-5])[^>]*>([\s\S]*?)<\/\1>/gi, (_, __, inner) => `\n##HEADING## ${clean(inner)}\n`)
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<(br|\/p|\/div|\/tr|\/ul|\/blockquote)[^>]*>/gi, '\n')
    .split('\n')
    .map(clean)
    .filter(Boolean)

// Split a page into heading-led chunks.
const chunkPage = (html, section, url) => {
  const chunks = []
  let current = { heading: section.label, lines: [] }
  const flush = () => {
    if (current.lines.length) chunks.push({ ...current })
  }
  for (const line of toLines(mainOf(html))) {
    if (line.startsWith('##HEADING##')) {
      flush()
      current = { heading: line.replace('##HEADING##', '').trim(), lines: [] }
    } else if (line !== '•' && line !== '×') {
      current.lines.push(line)
    }
  }
  flush()

  return chunks.map((chunk, i) => ({
    id: `${section.id}-${i}`,
    section: section.label,
    sectionId: section.id,
    heading: chunk.heading,
    url,
    text: chunk.lines.join('\n'),
  }))
}

// The contact page covers every BIT stream; keep IRM + shared info, drop obfuscated emails.
const filterContact = (chunks) =>
  chunks
    .map((chunk) => ({
      ...chunk,
      text: chunk.text
        .split('\n')
        .filter((line) => !/\b(IMD|NET|OSS)\b/.test(line) && !/enable javascript/i.test(line) && !/^Email:/i.test(line))
        .map((line) => line.replace(/^IRM:\s*/, 'IRM Program Coordinator: '))
        .join('\n'),
    }))
    .filter((chunk) => chunk.text.trim())

// Lines that are only link labels or UI chrome on the source pages.
const NOISE = /^(Admissions Information|View Outlines|Click here for a list of equivalent courses\.?|Please click on the course number to access more information|IMPORTANT|Visit the admissions website|Download the program brochure|Ask someone a question)$/i

const tidyChunks = (chunks) =>
  chunks
    .map((chunk) => ({ ...chunk, text: chunk.text.split('\n').filter((line) => !NOISE.test(line)).join('\n') }))
    .filter((chunk) => chunk.text.trim())

// Collapse a page into one chunk, keeping sub-headings inline (used for Contact).
const mergeChunks = (chunks, section, url) => [
  {
    id: `${section.id}-0`,
    section: section.label,
    sectionId: section.id,
    heading: section.label,
    url,
    text: chunks.map((c) => (c.heading === section.label ? c.text : `${c.heading}:\n${c.text}`)).join('\n\n'),
  },
]

const fetchText = async (url, attempts = 2) => {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (IRM student guide knowledge-base builder)' } })
    if (res.ok) return res.text()
    if (attempt >= attempts) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  }
}

// ---------- Courses ----------

const parseCourseRefs = (html) => {
  const refs = new Map()
  const pattern = /showCourse\.php\?ID=([A-Za-z0-9]+)&(?:amp;)?Program=IRM&(?:amp;)?Term=(Fall|Winter)'>([^<]*)<\/a>([\s\S]*?)(?=<\/br>|<br\s*\/?>\s*<img|<\/span>\s*<span class='course-title'>|$)/g
  for (const m of html.matchAll(pattern)) {
    const key = `${m[1]}|${m[2]}`
    const credits = m[3].match(/\(([\d.]+)\)/)?.[1]
    const title = clean(m[4]).replace(/^\[[^\]]*\]\s*/, '')
    if (!refs.has(key)) refs.set(key, { code: m[1], term: m[2], title: title || null, credits: credits ? Number(credits) : null })
  }
  return [...refs.values()]
}

const parseMeetings = (block) => {
  if (!block) return []
  const cells = [...block.matchAll(/<div class='cell small-\d+'>([\s\S]*?)<\/div>/g)].map((m) => clean(m[1]))
  const meetings = []
  for (let i = 0; i + 2 < cells.length; i++) {
    if (/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/.test(cells[i + 1]) && /\d{2}:\d{2}\s*-\s*\d{2}:\d{2}/.test(cells[i + 2])) {
      meetings.push({ section: cells[i], day: cells[i + 1], time: cells[i + 2].replace(/\s+/g, ' ') })
      i += 2
    }
  }
  return meetings
}

const parseCourse = (html, ref) => {
  const title = clean(html.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? '').replace(/^\[[^\]]*\]\s*/, '') || ref.title || ref.code
  const details = clean(html.match(/schedule-course-details'>([\s\S]*?)<\/div>/)?.[1] ?? '')
  const descBlock = html.match(/schedule-course-desc'>([\s\S]*?)<\/div>/)?.[1] ?? ''
  const paragraphs = [...descBlock.matchAll(/<p>([\s\S]*?)<\/p>/g)].map((m) => m[1])
  const prereqHtml = paragraphs.find((p) => /Prerequisites/i.test(p)) ?? ''
  const descHtml = paragraphs.filter((p) => p !== prereqHtml).join(' ')

  const yearMatch = details.match(/Year (\d)/)
  const credits = details.match(/\(([\d.]+) Credits?\)/)?.[1]
  const campus = details.split('|')[1]?.trim()
  const lectures = html.match(/<h4>Lectures<\/h4>([\s\S]*?)(?=<h4>|<div class="reveal"|$)/)?.[1]
  const tutorials = html.match(/<h4>Tutorials<\/h4>([\s\S]*?)(?=<h4>|<div class="reveal"|$)/)?.[1]

  const description = clean(descHtml)
  return {
    code: ref.code,
    title,
    year: yearMatch ? Number(yearMatch[1]) : null,
    term: ref.term,
    credits: credits ? Number(credits) : ref.credits,
    campus: campus || null,
    description: description.replace(/\s*Includes:.*$/i, '').trim(),
    includes: description.match(/Includes:\s*(.*)$/i)?.[1]?.trim() || null,
    prerequisites: clean(prereqHtml).replace(/^Prerequisites:\s*/i, '') || null,
    lectures: parseMeetings(lectures),
    tutorials: parseMeetings(tutorials),
    url: `${BASE}showCourse.php?ID=${ref.code}&Program=IRM&Term=${ref.term}`,
  }
}

// The course list table: one row per year, Fall cell then Winter cell.
const parseCourseListPlacement = (html) => {
  const placement = []
  const main = mainOf(html)
  const yearBlocks = main.split(/Year (\d)\s*</).slice(1)
  for (let i = 0; i < yearBlocks.length; i += 2) {
    const year = Number(yearBlocks[i])
    for (const ref of parseCourseRefs(yearBlocks[i + 1])) placement.push({ ...ref, year })
  }
  return placement
}

// ---------- Main ----------

const main = async () => {
  const chunks = []
  let placement = []

  for (const section of SECTIONS) {
    const url = BASE + section.path
    process.stdout.write(`Fetching ${section.label}… `)
    const html = await fetchText(url)
    let sectionChunks = tidyChunks(chunkPage(html, section, url))
    if (section.filter === 'contact') sectionChunks = mergeChunks(filterContact(sectionChunks), section, url)
    if (section.parse === 'courseList') {
      placement = parseCourseListPlacement(html)
      // The list itself is rebuilt from structured course data, so keep only the intro notice.
      sectionChunks = sectionChunks.slice(0, 1)
    }
    chunks.push(...sectionChunks)
    console.log(`${sectionChunks.length} chunks`)
  }

  // Schedule pages: record which course sections appear in each year/term timetable.
  const scheduleRefs = []
  for (const page of SCHEDULE_PAGES) {
    for (const term of ['Fall', 'Winter']) {
      process.stdout.write(`Fetching Schedule Year ${page.year} ${term}… `)
      const html = await fetchText(`${page.url}&Term=${term}`)
      const refs = parseCourseRefs(mainOf(html)).filter((r) => r.term === term)
      scheduleRefs.push(...refs.map((r) => ({ ...r, year: page.year })))
      console.log(`${refs.length} courses`)
    }
  }

  // Anything on a timetable but missing from the course list still belongs in the program map.
  for (const ref of scheduleRefs) {
    if (!placement.some((p) => p.code === ref.code && p.term === ref.term && p.year === ref.year)) placement.push(ref)
  }

  // One detail fetch per course code + term, then merged per course code.
  const courses = new Map()
  const detailKeys = new Map()
  for (const ref of placement) detailKeys.set(`${ref.code}|${ref.term}`, ref)
  for (const ref of detailKeys.values()) {
    process.stdout.write(`Fetching course ${ref.code} (${ref.term})… `)
    let html = ''
    try {
      html = await fetchText(`${BASE}showCourse.php?ID=${ref.code}&Program=IRM&Term=${ref.term}`)
    } catch (error) {
      process.stdout.write(`(detail page unavailable: ${error.message.split(' for ')[0]}) `)
    }
    const detail = parseCourse(html, ref)
    const existing = courses.get(ref.code)
    const offering = { term: ref.term, lectures: detail.lectures, tutorials: detail.tutorials, url: detail.url }
    if (existing) {
      existing.offerings.push(offering)
      for (const field of ['campus', 'description', 'includes', 'prerequisites', 'credits']) existing[field] ??= detail[field]
    } else {
      courses.set(ref.code, {
        code: detail.code,
        title: detail.title,
        credits: detail.credits,
        campus: detail.campus,
        description: detail.description || null,
        includes: detail.includes,
        prerequisites: detail.prerequisites,
        url: detail.url,
        offerings: [offering],
      })
    }
    console.log(detail.title)
  }

  const termOrder = (t) => (t === 'Fall' ? 0 : 1)
  placement = placement
    .map(({ year, term, code }) => ({ year, term, code }))
    .sort((a, b) => a.year - b.year || termOrder(a.term) - termOrder(b.term))

  const knowledge = {
    source: `${BASE}index.php?Program=IRM`,
    scrapedAt: new Date().toISOString(),
    disclaimer:
      'This resource is provided as a convenience. The Undergraduate Calendar is the University’s official statement and the public class schedule in Carleton Central has the most up to date information.',
    links: {
      schedule: Object.fromEntries(SCHEDULE_PAGES.map((p) => [p.year, p.url])),
      courseList: `${BASE}index.php?Program=IRM&Section=Courses&Page=List`,
      progression: `${BASE}index.php?Program=IRM&Section=Courses&Page=Progression`,
      progressionPdf: PROGRESSION_PDF,
      contact: `${BASE}index.php?Program=BIT&Section=Contact`,
    },
    chunks,
    programMap: placement,
    courses: [...courses.values()],
  }

  await mkdir(dirname(OUT), { recursive: true })
  await writeFile(OUT, `${JSON.stringify(knowledge, null, 2)}\n`)
  console.log(`\nWrote ${chunks.length} chunks, ${courses.size} courses and ${placement.length} program slots to ${OUT}`)
}

main().catch((error) => {
  console.error(`\nScrape failed: ${error.message}`)
  process.exit(1)
})
