import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import './App.css'
import { GuideMessage, TypingIndicator, UserMessage } from './components/ChatMessages'
import { SECTIONS, answerQuestion, answerSection, knowledgeMeta } from './lib/answerEngine'
import { MAX_SAVED_CHATS, byRecent, chatTitle, loadChats, saveChats, uid } from './lib/chatStorage'

const quickPrompts = [
  'What is the IRM program?',
  'What do I need to get in?',
  'What careers can IRM lead to?',
  'What courses will I take over the 4 years?',
]

const GREETING = 'Hi! I’m the IRM Program Guide. Whether you’re thinking about applying or already in the program, I can answer questions about the overview, program details, careers, admissions, schedules, courses and contacts.'
const GREETING_MESSAGE = { id: 'greeting', role: 'guide', text: GREETING }

const officialLinks = [
  { title: 'bitdegree.ca IRM program', url: 'https://bitdegree.ca/index.php?Program=IRM' },
  { title: 'Carleton Admissions', url: 'https://admissions.carleton.ca/' },
  { title: 'Undergraduate Calendar', url: 'https://calendar.carleton.ca/undergrad/undergradprograms/informationtechnology/' },
]

const updatedOn = new Date(knowledgeMeta.scrapedAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

// How long the guide "thinks" (typing dots) before its answer starts writing out.
const TYPING_DELAY_MS = [700, 1200]

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

// Show every answer in full (used when leaving a chat while an answer is still writing out).
const settleMessages = (messages) =>
  messages.some((m) => m.streaming) ? messages.map((m) => (m.streaming ? { ...m, streaming: false } : m)) : messages

const Icon = ({ name, size = 20 }) => {
  const paths = {
    plus: <><path d="M12 5v14M5 12h14" /></>,
    library: <><path d="M4 19V5M9 19V5M14 19V5M19 19V5" /><path d="M2 19h20" /></>,
    message: <><path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z" /></>,
    trash: <><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 13h10l1-13" /><path d="M10 11v6M14 11v6" /></>,
    send: <><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    close: <><path d="m6 6 12 12M18 6 6 18" /></>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

function App() {
  const [chats, setChats] = useState(loadChats)
  const [activeChatId, setActiveChatId] = useState(null) // null = a fresh chat on the welcome screen
  const [typingChatId, setTypingChatId] = useState(null)
  const [confirmingDelete, setConfirmingDelete] = useState(null) // a chat id, 'all', or null
  const [input, setInput] = useState('')
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const pendingReply = useRef(null) // { chatId, timer, message } while the typing dots are showing
  const chatAreaRef = useRef(null)
  const messagesRef = useRef(null)
  const followRef = useRef(true) // keep the newest text in view unless the reader scrolls up
  const lastScrollTop = useRef(0)
  const touchY = useRef(0)
  const streamingRef = useRef(false)

  const activeChat = chats.find((chat) => chat.id === activeChatId) ?? null
  const messages = activeChat?.messages ?? []
  const hasConversation = Boolean(activeChat)
  const isStreaming = messages.some((m) => m.streaming)
  const typing = typingChatId !== null && typingChatId === activeChatId
  const recentChats = [...chats].sort(byRecent)

  useEffect(() => {
    saveChats(chats)
  }, [chats])

  // ---- Chat data helpers ----

  const updateChat = (chatId, update) => setChats((current) => current.map((chat) => (chat.id === chatId ? update(chat) : chat)))

  const appendMessage = (chatId, message) =>
    updateChat(chatId, (chat) => ({ ...chat, updatedAt: Date.now(), messages: [...chat.messages, message] }))

  const updateMessage = (messageId, changes) =>
    setChats((current) =>
      current.map((chat) =>
        chat.messages.some((m) => m.id === messageId)
          ? { ...chat, messages: chat.messages.map((m) => (m.id === messageId ? { ...m, ...changes } : m)) }
          : chat,
      ),
    )

  const finishStreaming = useCallback((messageId) => {
    setChats((current) =>
      current.map((chat) =>
        chat.messages.some((m) => m.id === messageId)
          ? { ...chat, messages: chat.messages.map((m) => (m.id === messageId ? { ...m, streaming: false } : m)) }
          : chat,
      ),
    )
  }, [])

  const rateMessage = (messageId, rating) => {
    updateMessage(messageId, { rating })
    try {
      const existing = JSON.parse(localStorage.getItem('irm-feedback') || '[]')
      existing.push({ messageId, rating, date: new Date().toISOString() })
      localStorage.setItem('irm-feedback', JSON.stringify(existing))
    } catch {
      // The rating is still kept on the message if the feedback log can't be written.
    }
  }

  // ---- Replies ----

  // Show a reply that's still "typing" in full, in the chat it belongs to
  // (a new question or switching chats shouldn't lose it).
  const flushPendingReply = () => {
    const pending = pendingReply.current
    if (!pending) return
    clearTimeout(pending.timer)
    pendingReply.current = null
    setTypingChatId(null)
    appendMessage(pending.chatId, { ...pending.message, streaming: false })
  }

  const cancelPendingReply = (chatId) => {
    const pending = pendingReply.current
    if (!pending || (chatId && pending.chatId !== chatId)) return
    clearTimeout(pending.timer)
    pendingReply.current = null
    setTypingChatId(null)
  }

  const reply = (userText, getAnswer) => {
    flushPendingReply()
    followRef.current = true
    setConfirmingDelete(null)
    const now = Date.now()
    const question = { id: uid(), role: 'user', text: userText }
    const answer = { id: uid(), role: 'guide', ...getAnswer(), streaming: !prefersReducedMotion() }

    let chatId = activeChatId
    if (chatId) {
      updateChat(chatId, (chat) => ({ ...chat, updatedAt: now, messages: [...settleMessages(chat.messages), question] }))
    } else {
      chatId = uid()
      const chat = { id: chatId, title: chatTitle(userText), createdAt: now, updatedAt: now, messages: [question] }
      setChats((current) => [chat, ...current].sort(byRecent).slice(0, MAX_SAVED_CHATS))
      setActiveChatId(chatId)
    }
    setTypingChatId(chatId)

    const [min, max] = TYPING_DELAY_MS
    const timer = window.setTimeout(() => {
      pendingReply.current = null
      setTypingChatId(null)
      appendMessage(chatId, answer)
    }, min + Math.random() * (max - min))
    pendingReply.current = { chatId, timer, message: answer }
  }

  const sendMessage = (text = input) => {
    const clean = text.trim()
    if (!clean) return
    setInput('')
    reply(clean, () => answerQuestion(clean))
  }

  const openSection = (section) => reply(`Show me ${section.label}`, () => answerSection(section.id))

  // ---- Recent chats ----

  const leaveActiveChat = () => {
    flushPendingReply()
    if (activeChatId) updateChat(activeChatId, (chat) => ({ ...chat, messages: settleMessages(chat.messages) }))
    setConfirmingDelete(null)
    setSidebarOpen(false)
  }

  const startNewChat = () => {
    leaveActiveChat()
    setActiveChatId(null)
  }

  const openChat = (chatId) => {
    if (chatId === activeChatId) {
      setConfirmingDelete(null)
      setSidebarOpen(false)
      return
    }
    leaveActiveChat()
    setActiveChatId(chatId)
  }

  const deleteChat = (chatId) => {
    cancelPendingReply(chatId)
    setChats((current) => current.filter((chat) => chat.id !== chatId))
    if (chatId === activeChatId) setActiveChatId(null)
    setConfirmingDelete(null)
  }

  const clearAllChats = () => {
    cancelPendingReply()
    setChats([])
    setActiveChatId(null)
    setConfirmingDelete(null)
  }

  // ---- Scrolling ----

  useEffect(() => () => clearTimeout(pendingReply.current?.timer), [])

  useEffect(() => {
    streamingRef.current = isStreaming
  }, [isStreaming])

  // Opening a chat jumps straight to its latest message; the welcome screen starts at the top.
  useLayoutEffect(() => {
    followRef.current = true
    const area = chatAreaRef.current
    if (area) area.scrollTop = activeChatId ? area.scrollHeight : 0
  }, [activeChatId])

  // Follow the conversation as it grows: glide to new messages, track streaming text closely.
  useEffect(() => {
    const area = chatAreaRef.current
    const list = messagesRef.current
    if (!area || !list) return undefined
    const observer = new ResizeObserver(() => {
      if (!followRef.current) return
      const smooth = !streamingRef.current && !prefersReducedMotion()
      area.scrollTo({ top: area.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    })
    observer.observe(list)
    return () => observer.disconnect()
  }, [hasConversation])

  // Scrolling up pauses auto-follow; returning to the bottom resumes it.
  const handleScroll = () => {
    const area = chatAreaRef.current
    const distanceFromBottom = area.scrollHeight - area.scrollTop - area.clientHeight
    if (distanceFromBottom < 8) followRef.current = true
    else if (area.scrollTop < lastScrollTop.current) followRef.current = false
    lastScrollTop.current = area.scrollTop
  }
  const handleWheel = (event) => {
    if (event.deltaY < 0 && chatAreaRef.current.scrollTop > 0) followRef.current = false
  }
  const handleTouchStart = (event) => {
    touchY.current = event.touches[0].clientY
  }
  const handleTouchMove = (event) => {
    if (event.touches[0].clientY - touchY.current > 4 && chatAreaRef.current.scrollTop > 0) followRef.current = false
  }

  const cancelOnEscape = (event) => {
    if (event.key === 'Escape') setConfirmingDelete(null)
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">IRM</div>
          <div>
            <strong>IRM Guide</strong>
            <span>Carleton · Algonquin</span>
          </div>
          <button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close menu"><Icon name="close" /></button>
        </div>

        <button className="new-chat" onClick={startNewChat}>
          <Icon name="plus" size={18} /> New chat
        </button>

        <section className="recent" aria-labelledby="recent-heading">
          <div className="recent-header" onKeyDown={cancelOnEscape}>
            <p className="sidebar-label" id="recent-heading">RECENT CHATS</p>
            {recentChats.length > 0 &&
              (confirmingDelete === 'all' ? (
                <span className="confirm-inline">
                  Clear all?
                  <button className="confirm-danger" onClick={clearAllChats}>Clear</button>
                  <button className="confirm-cancel" onClick={() => setConfirmingDelete(null)} autoFocus>Cancel</button>
                </span>
              ) : (
                <button className="text-button" onClick={() => setConfirmingDelete('all')}>Clear all</button>
              ))}
          </div>

          {recentChats.length === 0 ? (
            <p className="recent-empty">No chats yet. Your conversations will be saved here, in this browser.</p>
          ) : (
            <ul className="recent-list">
              {recentChats.map((chat) => {
                const active = chat.id === activeChatId
                const confirming = confirmingDelete === chat.id
                return (
                  <li key={chat.id} className={`${active ? 'active' : ''} ${confirming ? 'confirming' : ''}`} onKeyDown={cancelOnEscape}>
                    {confirming ? (
                      <div className="recent-confirm">
                        <span>Delete this chat?</span>
                        <button className="confirm-danger" onClick={() => deleteChat(chat.id)}>Delete</button>
                        <button className="confirm-cancel" onClick={() => setConfirmingDelete(null)} autoFocus>Cancel</button>
                      </div>
                    ) : (
                      <>
                        <button className="recent-open" onClick={() => openChat(chat.id)} title={chat.title} aria-current={active ? 'page' : undefined}>
                          <Icon name="message" size={16} /> <span>{chat.title}</span>
                        </button>
                        <button className="recent-delete" onClick={() => setConfirmingDelete(chat.id)} aria-label={`Delete chat: ${chat.title}`} title="Delete chat">
                          <Icon name="trash" size={16} />
                        </button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <div className="sidebar-section">
          <p className="sidebar-label">OFFICIAL LINKS</p>
          {officialLinks.map((link) => (
            <a key={link.url} className="sidebar-link" href={link.url} target="_blank" rel="noreferrer">
              <Icon name="library" size={17} /> <span>{link.title}</span>
            </a>
          ))}
        </div>

        <p className="sidebar-note">Unofficial guide built from public bitdegree.ca information, for anyone researching the IRM program. Chats are saved only in this browser.</p>
      </aside>

      {sidebarOpen && <button className="backdrop" aria-label="Close menu" onClick={() => setSidebarOpen(false)} />}

      <main className="chat-main">
        <header className="mobile-header">
          <button className="icon-button" onClick={() => setSidebarOpen(true)} aria-label="Open menu"><Icon name="menu" /></button>
          <div className="brand-mark small" aria-hidden="true">IRM</div>
          <strong>IRM Guide</strong>
        </header>

        <section className="chat-area" ref={chatAreaRef} onScroll={handleScroll} onWheel={handleWheel} onTouchStart={handleTouchStart} onTouchMove={handleTouchMove}>
          {!hasConversation ? (
            <div className="welcome">
              <div className="guide-emblem">
                <svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 7c-7 0-12 5-12 12 0 6 4 11 10 12v8h4v-8c6-1 10-6 10-12 0-7-5-12-12-12Z" /><path d="M17 19h14M24 19v12" /></svg>
              </div>
              <p className="eyebrow">CARLETON UNIVERSITY · IRM</p>
              <h1>How can I help you today?</h1>
              <p className="welcome-copy">Whether you’re researching the program or already enrolled, ask anything about Information Resource Management at Carleton and Algonquin, or pick a section below.</p>
              <div className="prompt-grid">
                {quickPrompts.map((prompt) => (
                  <button key={prompt} onClick={() => sendMessage(prompt)}>{prompt}<span>→</span></button>
                ))}
              </div>
              <nav className="section-picker" aria-label="Browse a section">
                <p>BROWSE A SECTION</p>
                <div>
                  {SECTIONS.map((section) => (
                    <button key={section.id} onClick={() => openSection(section)}>{section.label}</button>
                  ))}
                </div>
              </nav>
            </div>
          ) : (
            <div className="messages" ref={messagesRef}>
              <GuideMessage message={GREETING_MESSAGE} />
              {messages.map((message) =>
                message.role === 'user' ? (
                  <UserMessage key={message.id} text={message.text} />
                ) : (
                  <GuideMessage key={message.id} message={message} rating={message.rating} onRate={rateMessage} onStreamEnd={finishStreaming} />
                ),
              )}
              {typing && <TypingIndicator />}
            </div>
          )}
        </section>

        <footer className="composer-wrap">
          <form className="composer" onSubmit={(event) => { event.preventDefault(); sendMessage() }}>
            <input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Ask about IRM…" aria-label="Ask about IRM" />
            <button type="submit" aria-label="Send message" disabled={!input.trim()}><Icon name="send" size={18} /></button>
          </form>
          <p>Answers come from the <a href={knowledgeMeta.source} target="_blank" rel="noreferrer">bitdegree.ca IRM pages</a> (updated {updatedOn}). This is not official university guidance. <a href="https://calendar.carleton.ca/" target="_blank" rel="noreferrer">Verify in the Undergraduate Calendar.</a></p>
        </footer>
      </main>
    </div>
  )
}

export default App
