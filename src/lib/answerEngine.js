// Answers IRM questions from the knowledge base scraped from bitdegree.ca
// (see scripts/scrape-irm.mjs). Everything here runs in the browser; no API calls.

import knowledge from '../data/irmKnowledge.json'

const SITE_HOME = knowledge.source

// Mirrors the section navigation at the top of bitdegree.ca/index.php?Program=IRM
export const SECTIONS = [
  { id: 'overview', label: 'Overview', url: SITE_HOME },
  { id: 'details', label: 'Program Details', url: `${SITE_HOME}&Section=Details` },
  { id: 'careers', label: 'Careers', url: `${SITE_HOME}&Section=Careers` },
  { id: 'admissions', label: 'Admissions', url: `${SITE_HOME}&Section=Admissions` },
  { id: 'schedule', label: 'Schedule', url: knowledge.links.schedule[1] },
  { id: 'courses', label: 'Courses', url: knowledge.links.courseList },
  { id: 'contact', label: 'Contact', url: knowledge.links.contact },
]

const sectionById = Object.fromEntries(SECTIONS.map((s) => [s.id, s]))
const coursesByCode = Object.fromEntries(knowledge.courses.map((c) => [c.code.toUpperCase(), c]))
const DAY_NAMES = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' }
const DAY_ORDER = Object.keys(DAY_NAMES)
const ORDINAL = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th' }
const SHORT_DISCLAIMER = 'Timetables change. Carleton Central and the Undergraduate Calendar are the official sources.'

const contactSource = { title: 'Contact', url: knowledge.links.contact }
const src = (sectionId, title, url) => ({ title: title ?? sectionById[sectionId].label, url: url ?? sectionById[sectionId].url })

// ---------------------------------------------------------------------------
// Text processing
// ---------------------------------------------------------------------------

const STOPWORDS = new Set(
  'a an and are as at be by can could do does for from get got have how i if in into is it its me my of on or our so than that the their them then there these they this to us was we what when where which who why will with would you your about tell know need want any some please more much many also just like should irm program have has had take taking took go going there offer offered does did doing been being'.split(' '),
)

// Collapse related words onto one term so different phrasings match the site's wording.
const SYNONYMS = {
  coop: 'coop', 'co-op': 'coop', cooperative: 'coop', 'co-operative': 'coop', internship: 'coop', placement: 'coop', 'work-term': 'coop',
  job: 'career', jobs: 'career', career: 'career', careers: 'career', employment: 'career', employer: 'career', employers: 'career', hire: 'career', work: 'career', occupation: 'career', graduates: 'career', graduate: 'career',
  apply: 'admission', applying: 'admission', application: 'admission', admission: 'admission', admissions: 'admission', eligible: 'admission', eligibility: 'admission', entrance: 'admission', accepted: 'admission',
  tuition: 'tuition', fee: 'tuition', fees: 'tuition', cost: 'tuition', costs: 'tuition', price: 'tuition',
  lab: 'laboratory', labs: 'laboratory', laboratory: 'laboratory', laboratories: 'laboratory', facility: 'facility', facilities: 'facility', equipment: 'laboratory',
  library: 'library', libraries: 'library', macodrum: 'library',
  diploma: 'diploma', lit: 'diploma', technician: 'diploma',
  degree: 'degree', bachelor: 'degree', bit: 'degree',
  minor: 'minor', minors: 'minor', specialty: 'minor', speciality: 'minor', specialization: 'minor', concentration: 'minor',
  french: 'french', language: 'french',
  ottawa: 'ottawa', capital: 'ottawa', city: 'ottawa',
  phone: 'contact', email: 'contact', contact: 'contact', call: 'contact', office: 'contact', address: 'contact', reach: 'contact', located: 'contact', location: 'contact', hours: 'contact', telephone: 'contact', touch: 'contact', coordinator: 'coordinator', coordinators: 'coordinator', advisor: 'coordinator', adviser: 'coordinator',
  outline: 'outline', outlines: 'outline', syllabus: 'outline', syllabi: 'outline',
  bridge: 'bridge', transfer: 'bridge',
  long: 'duration', duration: 'duration', years: 'duration', length: 'duration',
  suit: 'suited', suited: 'suited', right: 'suited', fit: 'suited', enjoy: 'suited',
  industry: 'industry', trends: 'industry',
  math: 'math', maths: 'math', mathematics: 'math',
  learn: 'skill', learning: 'skill', teach: 'skill', taught: 'skill', cover: 'skill', covers: 'skill', covering: 'skill', topics: 'skill', skill: 'skill', skills: 'skill', skillset: 'skill', competencies: 'skill',
}

const stem = (word) => {
  if (word.length <= 4) return word
  return word.replace(/(ies)$/, 'y').replace(/(ing|ed|es|s)$/, '')
}

const tokenize = (text) =>
  text
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^a-z0-9-]+/)
    .flatMap((w) => (w.includes('-') && !SYNONYMS[w] ? w.split('-') : [w]))
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => SYNONYMS[w] ?? stem(w))

// ---------------------------------------------------------------------------
// Retrieval index (BM25 over section chunks + course descriptions)
// ---------------------------------------------------------------------------

const termFreq = (tokens) => {
  const tf = new Map()
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1)
  return tf
}

const chunkDocs = knowledge.chunks.map((chunk) => {
  // Headings and section names are strong signals, so weight them up.
  const tokens = [...tokenize(chunk.text), ...tokenize(`${chunk.heading} ${chunk.heading} ${chunk.section} ${chunk.section}`)]
  return { chunk, tf: termFreq(tokens), length: tokens.length }
})

// Course pages answer things the section pages only mention in passing (the minor, French, etc.).
// MINOR and MINOR2 share one description, so index it once.
const courseDocs = knowledge.courses
  .filter((c) => c.description && c.code !== 'MINOR2')
  .map((course) => {
    const tokens = [...tokenize(`${course.title} ${course.title} ${course.description}`)]
    return { course, tf: termFreq(tokens), length: tokens.length }
  })

const documents = [...chunkDocs, ...courseDocs]

const avgLength = documents.reduce((sum, d) => sum + d.length, 0) / documents.length
const docFreq = new Map()
for (const doc of documents) for (const term of doc.tf.keys()) docFreq.set(term, (docFreq.get(term) ?? 0) + 1)

const idf = (term) => {
  const n = docFreq.get(term) ?? 0
  return Math.log(1 + (documents.length - n + 0.5) / (n + 0.5))
}

const bm25 = (queryTokens, doc, k1 = 1.2, b = 0.75) =>
  [...new Set(queryTokens)].reduce((score, term) => {
    const f = doc.tf.get(term) ?? 0
    if (!f) return score
    return score + idf(term) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * doc.length) / avgLength)))
  }, 0)

// When a question names a section's topic outright, favour that section.
const SECTION_HINTS = {
  career: 'careers',
  admission: 'admissions',
  tuition: 'admissions',
  contact: 'contact',
  coordinator: 'contact',
  outline: 'outlines',
  laboratory: 'details',
  facility: 'details',
  bridge: 'details',
  suited: 'overview',
  duration: 'overview',
  diploma: 'overview',
}
const SECTION_BOOST = 2.5

const search = (question) => {
  const queryTokens = tokenize(question)
  if (!queryTokens.length) return []
  const hinted = new Set(queryTokens.map((t) => SECTION_HINTS[t]).filter(Boolean))
  return documents
    .map((doc) => {
      let score = bm25(queryTokens, doc)
      if (score > 0 && doc.chunk && hinted.has(doc.chunk.sectionId)) score += SECTION_BOOST
      return { chunk: doc.chunk, course: doc.course, score }
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
}

// For long chunks, keep the parts most relevant to the question (in original order).
// Blocks are blank-line separated groups (e.g. one office on the Contact page) or,
// failing that, individual paragraphs. Bulleted lists are always kept whole.
const focusText = (text, question, maxBlocks = 3) => {
  if (text.length < 700 || /\n• /.test(text)) return text
  const blocks = text.includes('\n\n') ? text.split('\n\n') : text.split('\n')
  if (blocks.length <= maxBlocks) return text
  const q = new Set(tokenize(question))
  // Words that are rare within this chunk (e.g. "coordinator" on the Contact page) count
  // for more than ones most blocks share (e.g. phone/office/hours, which all map to "contact").
  const blockTokens = blocks.map((block) => new Set(tokenize(block)))
  const localIdf = (t) => {
    const n = blockTokens.filter((tokens) => tokens.has(t)).length
    return Math.log(1 + (blocks.length - n + 0.5) / (n + 0.5))
  }
  const scored = blockTokens.map((tokens, i) => ({
    i,
    score: [...tokens].filter((t) => q.has(t)).reduce((sum, t) => sum + localIdf(t), 0),
  }))
  const best = scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score)
  if (!best.length) return blocks.slice(0, maxBlocks).join('\n\n')
  // Keep blocks that score close to the best one, so a question names just the relevant office.
  const keep = new Set(best.filter((s) => s.score >= best[0].score * 0.6).slice(0, maxBlocks).map((s) => s.i))
  return blocks.filter((_, i) => keep.has(i)).join(text.includes('\n\n') ? '\n\n' : '\n')
}

// ---------------------------------------------------------------------------
// Courses & schedules
// ---------------------------------------------------------------------------

// Groups meetings by section, e.g. "Tue & Thu 10:00 - 11:30 or Mon 14:30 - 16:30".
const formatMeetings = (meetings) => {
  const groups = new Map()
  for (const m of meetings) {
    const key = `${m.section}|${m.time}`
    const group = groups.get(key) ?? { time: m.time, days: [] }
    if (!group.days.includes(m.day)) group.days.push(m.day)
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((g) => ({ ...g, days: g.days.sort((a, b) => DAY_ORDER.indexOf(a) - DAY_ORDER.indexOf(b)) }))
    .sort((a, b) => DAY_ORDER.indexOf(a.days[0]) - DAY_ORDER.indexOf(b.days[0]) || a.time.localeCompare(b.time))
    .map((g) => `${g.days.join(' & ')} ${g.time.replace(' - ', '–')}`)
    .filter((v, i, all) => all.indexOf(v) === i)
    .join(' or ')
}

const sectionCount = (meetings) => new Set(meetings.map((m) => m.section)).size

const formatOffering = (offering) => {
  const parts = []
  if (offering.lectures.length) parts.push(`Lecture${sectionCount(offering.lectures) > 1 ? ' (one of)' : ''} ${formatMeetings(offering.lectures)}`)
  if (offering.tutorials.length) parts.push(`Tutorial/lab${sectionCount(offering.tutorials) > 1 ? ' (one of)' : ''} ${formatMeetings(offering.tutorials)}`)
  return parts.join(' · ')
}

const placementsOf = (code) => knowledge.programMap.filter((p) => p.code === code)

const describeCourse = (course) => {
  const byYear = new Map()
  for (const p of placementsOf(course.code)) {
    const terms = byYear.get(p.year) ?? []
    if (!terms.includes(p.term)) terms.push(p.term)
    byYear.set(p.year, terms)
  }
  const where = [...byYear].map(([y, terms]) => `Year ${y} ${terms.join(' & ')}`).join(', ')
  const lines = [`**${course.code}: ${course.title}**`]
  const facts = [where, course.credits != null ? `${course.credits} credit` : null, course.campus ? `taught at ${course.campus}` : null].filter(Boolean)
  if (facts.length) lines.push(facts.join(' · '))
  if (course.description) lines.push(course.description)
  if (course.includes) lines.push(`Includes: ${course.includes}`)
  if (course.prerequisites) lines.push(`Prerequisites: ${course.prerequisites}`)
  for (const offering of course.offerings) {
    const times = formatOffering(offering)
    if (times) lines.push(`• ${offering.term}: ${times}`)
  }
  if (!course.description && !course.prerequisites) lines.push('The detailed course page is not available on bitdegree.ca right now. Check the Undergraduate Calendar for the full description.')
  return lines.join('\n')
}

const courseAnswer = (codes) => {
  const courses = codes.map((c) => coursesByCode[c.toUpperCase()]).filter(Boolean)
  return {
    section: 'Courses',
    text: courses.map(describeCourse).join('\n\n'),
    sources: [
      ...courses.map((c) => ({ title: `${c.code} details`, url: c.url })),
      src('courses', 'Course List'),
      { title: 'Undergraduate Calendar', url: 'https://calendar.carleton.ca/undergrad/undergradprograms/informationtechnology/' },
    ],
  }
}

const COURSE_CODE = /\b([a-z]{3,4})\s*-?\s*(\d{4}|x{4})\b/gi

const findCourseCodes = (question) => {
  const codes = []
  for (const m of question.matchAll(COURSE_CODE)) {
    let code = `${m[1]}${m[2]}`.toUpperCase()
    if (code === 'ITEC1401') code = 'BIT1400' // listed on the site as [BIT1400/ITEC1401]
    if (code.startsWith('FREN')) code = 'FRENXXXX'
    if (!codes.includes(code)) codes.push(code)
  }
  return codes
}

// Match a course by its title, e.g. "what is data visualization about?"
const findCourseByTitle = (question) => {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ')} `
  const hits = knowledge.courses
    .filter((c) => !/^MINOR/.test(c.code) && !/^FREN/.test(c.code))
    .map((c) => ({ c, title: c.title.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() }))
    .filter(({ title }) => title.length > 6 && q.includes(` ${title} `))
    .sort((a, b) => b.title.length - a.title.length)
  return hits[0]?.c ?? null
}

const detectYear = (question) => {
  // "the 4-year program" is the program's length, not 4th year.
  const q = question.replace(/\b(?:4|four)[- ]years?\s+(?:program|programme|degree|bachelor|honours)\b/g, 'program')
  const m = q.match(/\b(?:year\s*([1-4])|([1-4])(?:st|nd|rd|th)?\s*[- ]?year|(first|second|third|fourth|final|last)\s*[- ]?year)\b/)
  if (!m) return null
  if (m[1] || m[2]) return Number(m[1] || m[2])
  return { first: 1, second: 2, third: 3, fourth: 4, final: 4, last: 4 }[m[3]]
}

const detectTerm = (q) => (/\bfall\b|\bautumn\b|\bseptember\b/.test(q) ? 'Fall' : /\bwinter\b|\bjanuary\b/.test(q) ? 'Winter' : null)

const courseLine = (code, withTimes) => {
  const c = coursesByCode[code.toUpperCase()]
  if (!c) return `• ${code}`
  const label = /^MINOR/.test(c.code) ? 'Minor course (your choice)' : /^FREN/.test(c.code) ? 'French language course (FRENxxxx)' : `${c.code} ${c.title}`
  let line = `• ${label}${c.campus && !/^(MINOR|FREN)/.test(c.code) ? ` (${c.campus.replace(' University', '').replace(' College', '')})` : ''}`
  if (withTimes) {
    const offering = c.offerings.find((o) => o.term === withTimes)
    const times = offering && formatOffering(offering)
    if (times) line += ` — ${times}`
  }
  return line
}

const termBlock = (year, term, withTimes) => {
  const slots = knowledge.programMap.filter((p) => p.year === year && p.term === term)
  return [`**Year ${year}, ${term}**`, ...slots.map((s) => courseLine(s.code, withTimes ? term : null))].join('\n')
}

const yearAnswer = (year, term, withTimes) => {
  const terms = term ? [term] : ['Fall', 'Winter']
  return {
    section: withTimes ? 'Schedule' : 'Courses',
    text: [
      withTimes ? `Here is the published ${ORDINAL[year]} year timetable${term ? ` for ${term}` : ''}:` : `These are the ${ORDINAL[year]} year IRM courses${term ? ` for ${term}` : ''}:`,
      ...terms.map((t) => termBlock(year, t, withTimes)),
      SHORT_DISCLAIMER,
    ].join('\n\n'),
    sources: [
      src('schedule', `Schedule: ${ORDINAL[year]} Year`, knowledge.links.schedule[year]),
      src('courses', 'Course List'),
      { title: 'Current Course Path (PDF)', url: knowledge.links.progressionPdf },
    ],
  }
}

const fullCourseList = () => ({
  section: 'Courses',
  text: [
    'Here is the full IRM course list by year. Every course is 0.5 credit. Ask about any course code (for example "IRM2006") for its description, prerequisites and times.',
    ...[1, 2, 3, 4].flatMap((y) => ['Fall', 'Winter'].map((t) => termBlock(y, t, false))),
    SHORT_DISCLAIMER,
  ].join('\n\n'),
  sources: [
    src('courses', 'Course List'),
    { title: 'Current Course Path (PDF)', url: knowledge.links.progressionPdf },
    { title: 'Course Outlines', url: `${SITE_HOME}&Section=Courses&Page=Course%20Outlines` },
  ],
})

const scheduleOverview = () => ({
  section: 'Schedule',
  text: [
    'bitdegree.ca publishes a weekly timetable for each year of IRM, split into Fall and Winter terms. Courses are taught at both Carleton University and Algonquin College.',
    'Ask me something like "Year 2 winter schedule" or "When is IRM4900?" and I’ll give you the days and times.',
    SHORT_DISCLAIMER,
  ].join('\n\n'),
  sources: [1, 2, 3, 4].map((y) => ({ title: `${ORDINAL[y]} Year`, url: knowledge.links.schedule[y] })),
})

const prerequisiteAnswer = () => {
  const withPrereqs = knowledge.courses.filter((c) => c.prerequisites && !/^restricted to students/i.test(c.prerequisites))
  return {
    section: 'Courses',
    text: [
      'These IRM courses list specific prerequisites on bitdegree.ca:',
      withPrereqs.map((c) => `• ${c.code} ${c.title}: ${c.prerequisites}`).join('\n'),
      'All other courses are restricted to students in the B.I.T. degree program. The Current Course Path PDF shows how courses lead into each other.',
    ].join('\n\n'),
    sources: [src('courses', 'Course List'), { title: 'Current Course Path (PDF)', url: knowledge.links.progressionPdf }, { title: 'Undergraduate Calendar', url: 'https://calendar.carleton.ca/undergrad/' }],
  }
}

// ---------------------------------------------------------------------------
// Section answers (used by the header tabs and by direct "tell me about X")
// ---------------------------------------------------------------------------

const chunksFor = (sectionId) => knowledge.chunks.filter((c) => c.sectionId === sectionId)

const formatChunk = (chunk, question) => {
  const body = question ? focusText(chunk.text, question) : chunk.text
  const generic = chunk.heading === chunk.section || chunk.heading.length > 70
  return generic ? body : `**${chunk.heading}**\n${body}`
}

const INTROS = {
  overview: 'Here’s the IRM program overview from bitdegree.ca:',
  details: 'Here are the key program details:',
  careers: 'Here’s what bitdegree.ca says about IRM careers:',
  admissions: 'Here are the IRM admission requirements:',
  contact: 'Here’s who to contact about IRM:',
}

export const answerSection = (sectionId) => {
  if (sectionId === 'schedule') return scheduleOverview()
  if (sectionId === 'courses') return fullCourseList()
  const section = sectionById[sectionId]
  const chunks = chunksFor(sectionId)
  return {
    section: section.label,
    text: [INTROS[sectionId], ...chunks.map((c) => formatChunk(c))].filter(Boolean).join('\n\n'),
    sources: [src(sectionId)],
  }
}

// "What is IRM?" / "What will I learn?": Overview essentials plus the skill set from Program Details.
const aboutAnswer = () => {
  const overview = chunksFor('overview')
  const skills = chunksFor('details')
    .flatMap((c) => c.text.split('\n'))
    .find((line) => /skill set/i.test(line))
  return {
    section: 'Overview',
    text: [overview[0]?.text, overview[1] && formatChunk(overview[1]), skills].filter(Boolean).join('\n\n'),
    sources: [src('overview'), src('details')],
  }
}

// Whole-question patterns (anchored at the end) so "what is the IRM program coordinator…" doesn't match.
const ABOUT_INTENT = new RegExp(
  [
    String.raw`\bwhat(?: is|'s|’s|s) (?:the |this )?(?:irm|information resource management|program|degree)(?: program| degree)?(?: about)?\s*[?.!]*$`,
    String.raw`\b(?:tell me|explain|learn more) about (?:the |this )?(?:irm|program|information resource management)(?: program| degree)?\s*[?.!]*$`,
    String.raw`\bwhat (?:will|do|would|can|does) (?:i|you|students|one) (?:learn|study)\b`,
    String.raw`\bwhat does (?:the |this )?(?:irm|program|degree)(?: program| degree)? (?:cover|involve|teach|include)\b`,
    String.raw`\bwhat(?: is|'s|’s|s) (?:it|irm) about\b`,
    String.raw`\boverview of (?:the |this )?(?:irm|program)\b`,
  ].join('|'),
)

// "What can I do with an IRM degree?", "career prospects", "where do graduates work?"
const CAREER_INTENT = new RegExp(
  [
    String.raw`\bwhat (?:can|could) (?:i|you|graduates|students|one) (?:do|become) (?:with (?:an? |the |this |my )?(?:irm|degree|diploma|it|program)|after)\b`,
    String.raw`\b(?:career|job|employment) (?:options|prospects|opportunities|outcomes|paths?)\b`,
    String.raw`\bwhere (?:do|can|will) (?:graduates|grads|alumni|i|you) (?:work|get hired)\b`,
  ].join('|'),
)

// "What do I need to get in?", "How do I apply?" — but not "get in touch".
const ADMISSION_INTENT = new RegExp(
  [
    String.raw`\bget(?:ting)? in(?:to (?:irm|the program|this program|carleton|it))?\b(?! touch)`,
    String.raw`\bbe (?:admitted|accepted)\b`,
    String.raw`\b(?:admission|entrance|entry) requirements?\b`,
    String.raw`\b(?:requirements?|prerequisites?) (?:to|for) (?:get|apply|applying|enter|entering|join|admission|entry|entrance)\b`,
    String.raw`\bhow (?:do|can|would|should) (?:i|you|students|someone) (?:apply|join|enrol|enroll)\b`,
    String.raw`\bwhat (?:grades|marks|average) do (?:i|you) need\b`,
    String.raw`\b(?:high school|secondary school) (?:courses|credits|requirements|prerequisites)\b`,
  ].join('|'),
)

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

const fallback = {
  section: null,
  text: 'I don’t know. I couldn’t find that on the IRM program pages at bitdegree.ca. Try the IRM program coordinator, or Carleton Admissions if you’re thinking of applying. Current students can also ask their academic advisor.',
  sources: [contactSource, { title: 'Carleton Admissions', url: 'https://admissions.carleton.ca/' }, { title: 'Undergraduate Calendar', url: 'https://calendar.carleton.ca/undergrad/' }],
}

export const answerQuestion = (question) => {
  const q = question.toLowerCase().trim()

  // 1. Guardrails: privacy and requests this guide can't act on.
  if (/student (number|id|#)|\bsin\b|social insurance|\bmy (grades?|marks?|gpa|cgpa|transcript)\b|password|mc1 (password|login)/.test(q)) {
    return {
      section: null,
      text: 'Please don’t share student numbers, grades, passwords, or other personal information here. This chat can’t access or verify anyone’s Carleton record. Current students can sign in to Carleton Central or ask their academic advisor. Applicants should contact Carleton Admissions.',
      sources: [{ title: 'Carleton Central', url: 'https://central.carleton.ca/' }, { title: 'Carleton Admissions', url: 'https://admissions.carleton.ca/' }, contactSource],
    }
  }
  if (/register me|enrol me|enroll me|sign me up|waive|waiver|override|exception|drop (me|my)/.test(q)) {
    return {
      section: null,
      text: 'That’s outside what I can do. I can’t register you, grant waivers, or approve exceptions or overrides. Please contact the IRM program coordinator, or your academic advisor if you’re a current student.',
      sources: [contactSource, { title: 'Registration Override Requests', url: 'https://bitdegree.ca/index.php?Program=BIT&Section=Handbook&Page=RegistrationOverrides' }],
    }
  }

  // 2. Small talk.
  if (/^(hi|hello|hey|yo|good (morning|afternoon|evening))\b[\s!.?]*$/.test(q)) {
    return { section: null, text: 'Hi! Ask me anything about the IRM program, such as the overview, program details, careers, admissions, schedules, courses or contacts.', sources: [] }
  }
  if (/^(thanks|thank you|thx|ty|cheers)\b/.test(q)) {
    return { section: null, text: 'You’re welcome! Anything else about IRM I can help with?', sources: [] }
  }

  // 3. Specific courses, by code or by title.
  const codes = findCourseCodes(q).filter((c) => coursesByCode[c])
  if (codes.length) return courseAnswer(codes)
  if (findCourseCodes(q).length) {
    return {
      section: 'Courses',
      text: `I couldn’t find ${findCourseCodes(q).join(', ')} in the IRM course list on bitdegree.ca. It may belong to another program or be an elective. Check the Undergraduate Calendar or contact the IRM program coordinator.`,
      sources: [src('courses', 'Course List'), { title: 'Undergraduate Calendar', url: 'https://calendar.carleton.ca/undergrad/' }],
    }
  }
  const titled = findCourseByTitle(q)
  if (titled) return courseAnswer([titled.code])

  // 4. Year / term course and timetable questions.
  const year = detectYear(q)
  const term = detectTerm(q)
  const asksTimes = /schedule|timetable|time|when|what day|which day|hours|class(es)? (are|is) on/.test(q)
  const asksCourses = /course|class|subject|take|taking|study|studying|curriculum|learn/.test(q)
  if (year && (asksTimes || asksCourses || term)) return yearAnswer(year, term, asksTimes)

  // 5. Common whole-program questions.
  if (ADMISSION_INTENT.test(q)) return answerSection('admissions')
  if (CAREER_INTENT.test(q)) return answerSection('careers')
  if (/prereq|pre-req|prerequisite|requisite|before i can take|course path|progression/.test(q)) return prerequisiteAnswer()
  if (/course list|all (the )?courses|list of courses|what courses|which courses|courses (are|do)|curriculum/.test(q)) return fullCourseList()
  if (ABOUT_INTENT.test(q)) return aboutAnswer()
  if (asksTimes && /schedule|timetable|class/.test(q)) return scheduleOverview()

  // 6. Ranked search across every section of the site.
  const results = search(q)
  const top = results[0]
  if (!top || top.score < 2.2) return fallback
  const bestChunk = results.find((r) => r.chunk)
  // A course wins outright unless a section chunk scores about as well.
  if (top.course && !(bestChunk && bestChunk.score >= top.score * 0.85)) return courseAnswer([top.course.code])

  const lead = top.course ? bestChunk : top
  const picked = [lead]
  for (const r of results.filter((r) => r.chunk && r !== lead).slice(0, 3)) {
    if (picked.length >= 2) break
    if (r.score >= lead.score * 0.75 && r.chunk.text !== lead.chunk.text) picked.push(r)
  }

  const sources = []
  for (const r of picked) {
    if (!sources.some((s) => s.url === r.chunk.url)) sources.push({ title: r.chunk.section, url: r.chunk.url })
  }

  return {
    section: lead.chunk.section,
    text: picked.map((r) => (picked.length > 1 || r.chunk.heading !== r.chunk.section ? formatChunk(r.chunk, q) : focusText(r.chunk.text, q))).join('\n\n'),
    sources,
  }
}

export const knowledgeMeta = {
  source: SITE_HOME,
  scrapedAt: knowledge.scrapedAt,
}
