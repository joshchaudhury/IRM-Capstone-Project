// Recent chats are kept in this browser's localStorage, so they survive reloads and
// later visits on the same device. Nothing is sent anywhere.

const STORAGE_KEY = 'irm-guide-chats'
export const MAX_SAVED_CHATS = 50

export const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export const byRecent = (a, b) => b.updatedAt - a.updatedAt

// The first question becomes the chat's name in the sidebar.
export const chatTitle = (text) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 60 ? `${clean.slice(0, 57).trimEnd()}…` : clean
}

// Only keep fields the app renders, and only web links, so a damaged or edited
// storage entry can't break the page.
const cleanMessage = (m) => {
  const message = { id: m.id, role: m.role, text: m.text }
  if (typeof m.section === 'string') message.section = m.section
  if (Array.isArray(m.sources)) {
    message.sources = m.sources.filter((s) => s && typeof s.title === 'string' && typeof s.url === 'string' && /^https?:\/\//.test(s.url))
  }
  if (m.rating === 'up' || m.rating === 'down') message.rating = m.rating
  return message
}

const isMessage = (m) => Boolean(m) && typeof m.id === 'string' && (m.role === 'user' || m.role === 'guide') && typeof m.text === 'string'

export const loadChats = () => {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]')
    if (!Array.isArray(stored)) return []
    return stored
      .filter((chat) => chat && typeof chat.id === 'string' && Array.isArray(chat.messages))
      .map((chat) => {
        const messages = chat.messages.filter(isMessage).map(cleanMessage)
        const firstQuestion = messages.find((m) => m.role === 'user')
        return {
          id: chat.id,
          title: typeof chat.title === 'string' && chat.title ? chat.title : chatTitle(firstQuestion?.text ?? 'Conversation'),
          createdAt: Number(chat.createdAt) || 0,
          updatedAt: Number(chat.updatedAt) || 0,
          messages,
        }
      })
      .filter((chat) => chat.messages.some((m) => m.role === 'user'))
      .sort(byRecent)
      .slice(0, MAX_SAVED_CHATS)
  } catch {
    return []
  }
}

export const saveChats = (chats) => {
  try {
    const stored = chats.map((chat) => ({ ...chat, messages: chat.messages.map(cleanMessage) }))
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored))
  } catch {
    // Storage is full or blocked (e.g. some private browsing modes): chats still work for this visit.
  }
}
