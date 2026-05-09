import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import { 
  Plus, MessageSquare, Trash2, Send, Paperclip, 
  Image as ImageIcon, Mic, FileText, Brain, ChevronDown, ChevronRight, X, AlertTriangle, Settings
} from 'lucide-react';

// Error Boundary Component to prevent white screens
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true };
  }

  componentDidCatch(error, errorInfo) {
    console.error("React Crashed:", error, errorInfo);
    this.setState({ error, errorInfo });
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '2rem', color: 'red', backgroundColor: '#131314', height: '100vh' }}>
          <h1 style={{ display: 'flex', alignItems: 'center', gap: '10px' }}><AlertTriangle /> Application Crashed</h1>
          <p>An unexpected error occurred during rendering.</p>
          <pre style={{ backgroundColor: '#222', padding: '1rem', marginTop: '1rem', overflowX: 'auto' }}>
            {this.state.error && this.state.error.toString()}
            <br />
            {this.state.errorInfo && this.state.errorInfo.componentStack}
          </pre>
          <button 
            onClick={() => { localStorage.removeItem('gemma_chats'); window.location.reload(); }}
            style={{ marginTop: '1rem', padding: '0.5rem 1rem', cursor: 'pointer' }}
          >
            Clear Local Storage & Reload
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const generateId = () => Math.random().toString(36).substr(2, 9);

function ChatApp() {
  const [chats, setChats] = useState(() => {
    try {
      const saved = localStorage.getItem('gemma_chats');
      return saved ? JSON.parse(saved) : [{ id: generateId(), title: 'New Chat', messages: [] }];
    } catch (e) {
      return [{ id: generateId(), title: 'New Chat', messages: [] }];
    }
  });
  const [activeChatId, setActiveChatId] = useState(chats[0]?.id || null);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [thinkingCollapsed, setThinkingCollapsed] = useState({});
  const [globalContext, setGlobalContext] = useState(() => localStorage.getItem('gemma_global_context') || '');
  const [showSettings, setShowSettings] = useState(false);

  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    try {
      // Avoid saving File objects directly as it may cause issues, though JSON.stringify usually ignores them
      const safeChats = chats.map(chat => ({
        ...chat,
        messages: chat.messages.map(msg => ({
          ...msg,
          // Remove actual File objects before saving to localStorage
          attachments: msg.attachments?.map(att => ({ name: att.name, type: att.type })) || []
        }))
      }));
      localStorage.setItem('gemma_chats', JSON.stringify(safeChats));
    } catch (e) {
      console.error("Failed to save to local storage", e);
    }
  }, [chats]);

  useEffect(() => {
    localStorage.setItem('gemma_global_context', globalContext);
  }, [globalContext]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chats, activeChatId, isTyping]);

  const activeChat = chats.find(c => c.id === activeChatId) || chats[0];

  const createNewChat = () => {
    const newChat = { id: generateId(), title: 'New Chat', messages: [] };
    setChats([newChat, ...chats]);
    setActiveChatId(newChat.id);
  };

  const deleteChat = (e, id) => {
    e.stopPropagation();
    const newChats = chats.filter(c => c.id !== id);
    if (newChats.length === 0) {
      const newChat = { id: generateId(), title: 'New Chat', messages: [] };
      setChats([newChat]);
      setActiveChatId(newChat.id);
    } else {
      setChats(newChats);
      if (activeChatId === id) setActiveChatId(newChats[0].id);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    
    let type = 'unknown';
    if (file.type.startsWith('image/')) type = 'image';
    else if (file.type.startsWith('audio/')) type = 'audio';
    else if (file.type === 'application/pdf') type = 'pdf';
    else type = 'file';

    setAttachments([...attachments, { file, type, name: file.name }]);
    setShowAttachMenu(false);
    e.target.value = ''; 
  };

  const removeAttachment = (index) => {
    setAttachments(attachments.filter((_, i) => i !== index));
  };

  const toggleThinking = (msgId) => {
    setThinkingCollapsed(prev => ({ ...prev, [msgId]: !prev[msgId] }));
  };

  const sendMessage = async () => {
    if (!input.trim() && attachments.length === 0) return;

    const userMessage = {
      id: generateId(),
      role: 'user',
      content: input,
      attachments: [...attachments]
    };

    let updatedChats = chats.map(c => {
      if (c.id === activeChatId) {
        const newTitle = c.messages.length === 0 ? (input.slice(0, 30) || 'New Chat') : c.title;
        return { ...c, title: newTitle, messages: [...c.messages, userMessage] };
      }
      return c;
    });

    setChats(updatedChats);
    setInput('');
    setAttachments([]);
    setIsTyping(true);

    try {
      const formData = new FormData();
      const finalPrompt = globalContext.trim() 
        ? `[System Instructions: ${globalContext}]\n\n${userMessage.content}` 
        : userMessage.content;
      formData.append('text', finalPrompt);
      userMessage.attachments.forEach(att => {
        if (att.file) {
          formData.append('files', att.file);
        }
      });

      const res = await fetch('http://localhost:8088/chat', {
        method: 'POST',
        body: formData
      });

      if (!res.ok) throw new Error(`Backend returned ${res.status}`);
      const data = await res.json();
      
      const botMessage = {
        id: generateId(),
        role: 'bot',
        content: data?.response || "I didn't get a response.",
        thinking: data?.thinking || null 
      };

      setChats(prev => prev.map(c => 
        c.id === activeChatId ? { ...c, messages: [...c.messages, botMessage] } : c
      ));

    } catch (err) {
      console.error("Fetch error:", err);
      const fallbackMessage = {
        id: generateId(),
        role: 'bot',
        content: `**Local Model Error**\n\nCould not fetch response from the backend. Make sure the python server is running on port 8000.\n\nError details: ${err.message}`,
        thinking: "Attempted to connect to http://localhost:8000/chat but it failed."
      };
      setChats(prev => prev.map(c => 
        c.id === activeChatId ? { ...c, messages: [...c.messages, fallbackMessage] } : c
      ));
    } finally {
      setIsTyping(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar */}
      <div className="sidebar">
        <button className="new-chat-btn" onClick={createNewChat}>
          <Plus size={18} /> New chat
        </button>
        
        <div className="recent-chats-label">Recent</div>
        <div className="chat-history">
          {chats.map(chat => (
            <div 
              key={chat.id} 
              className={`chat-item ${activeChatId === chat.id ? 'active' : ''}`}
              onClick={() => setActiveChatId(chat.id)}
            >
              <MessageSquare size={16} />
              <span className="chat-item-title">{chat.title}</span>
              <button className="delete-chat-btn" onClick={(e) => deleteChat(e, chat.id)}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Main Area */}
      <div className="main-area">
        <div className="header">
          <div className="model-name">
            Gemma 4 E4B
            <span className="model-badge">Local</span>
          </div>
          <div style={{ position: 'relative' }}>
            <button 
              className="action-btn" 
              onClick={() => setShowSettings(!showSettings)}
              style={{ width: 'auto', padding: '0 12px', height: '32px', borderRadius: '16px', border: '1px solid var(--border-color)', fontSize: '0.8rem' }}
            >
              <Settings size={14} style={{ marginRight: '6px' }} />
              System Text
            </button>
            {showSettings && (
              <div style={{ position: 'absolute', top: '40px', right: '0', backgroundColor: 'var(--sidebar-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '12px', zIndex: 100, width: '300px', boxShadow: '0 8px 24px rgba(0,0,0,0.4)' }}>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '8px', display: 'flex', justifyContent: 'space-between' }}>
                  <span>Append to every prompt:</span>
                  <button onClick={() => setShowSettings(false)} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}><X size={14}/></button>
                </div>
                <textarea 
                  value={globalContext}
                  onChange={e => setGlobalContext(e.target.value)}
                  placeholder="e.g. Always answer concisely."
                  style={{ width: '100%', height: '80px', backgroundColor: 'var(--bg-color)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '8px', color: 'var(--text-main)', fontSize: '0.9rem', resize: 'none', outline: 'none' }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="chat-messages">
          {activeChat?.messages.length === 0 ? (
            <div className="empty-state">
              <h1>Hello, I'm Gemma</h1>
              <p style={{ color: 'var(--text-muted)' }}>How can I help you today?</p>
            </div>
          ) : (
            activeChat?.messages.map((msg) => (
              <div key={msg.id} className={`message-wrapper ${msg.role}`}>
                <div className={`message ${msg.role}`}>
                  {msg.role === 'user' && msg.attachments?.length > 0 && (
                    <div style={{ display: 'flex', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}>
                      {msg.attachments.map((att, i) => (
                        <div key={i} style={{ background: 'rgba(255,255,255,0.1)', padding: '4px 8px', borderRadius: '8px', fontSize: '0.8rem' }}>
                          📎 {att.name}
                        </div>
                      ))}
                    </div>
                  )}
                  
                  {msg.thinking && (
                    <div className="thinking-box">
                      <div 
                        className="thinking-header" 
                        style={{ cursor: 'pointer' }}
                        onClick={() => toggleThinking(msg.id)}
                      >
                        <Brain size={16} />
                        Thinking Process
                        {thinkingCollapsed[msg.id] ? <ChevronRight size={16} style={{marginLeft: 'auto'}} /> : <ChevronDown size={16} style={{marginLeft: 'auto'}} />}
                      </div>
                      {!thinkingCollapsed[msg.id] && (
                        <div className="markdown-body" style={{ fontSize: '0.9em' }}>
                          <ReactMarkdown>
                            {msg.thinking}
                          </ReactMarkdown>
                        </div>
                      )}
                    </div>
                  )}
                  {msg.content && (
                    <div className="markdown-body">
                      <ReactMarkdown>
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          {isTyping && (
            <div className="message-wrapper bot">
              <div className="message bot">
                <div className="thinking-box" style={{ marginBottom: 0 }}>
                  <div className="thinking-header">
                    <Brain size={16} className="animate-pulse" />
                    Thinking...
                  </div>
                </div>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        <div className="input-area-wrapper">
          {attachments.length > 0 && (
            <div className="file-attachments" style={{ paddingBottom: '12px' }}>
              {attachments.map((att, index) => (
                <div key={index} className="file-badge">
                  {att.type === 'image' ? <ImageIcon size={14} /> : 
                   att.type === 'audio' ? <Mic size={14} /> : 
                   att.type === 'pdf' ? <FileText size={14} /> : <Paperclip size={14} />}
                  <span style={{ maxWidth: '100px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {att.name}
                  </span>
                  <button className="remove-file" onClick={() => removeAttachment(index)}>
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="input-container">
            <div className="input-row">
              <div style={{ position: 'relative' }}>
                <button 
                  className="action-btn" 
                  onClick={() => setShowAttachMenu(!showAttachMenu)}
                >
                  <Plus size={20} />
                </button>
                
                {showAttachMenu && (
                  <div className="attachment-menu">
                    <button className="attachment-item" onClick={() => fileInputRef.current.click()}>
                      <ImageIcon size={18} /> Image
                    </button>
                    <button className="attachment-item" onClick={() => fileInputRef.current.click()}>
                      <Mic size={18} /> Audio
                    </button>
                    <button className="attachment-item" onClick={() => fileInputRef.current.click()}>
                      <FileText size={18} /> PDF Document
                    </button>
                  </div>
                )}
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  className="hidden-input" 
                  onChange={handleFileUpload}
                  accept="image/*,audio/*,application/pdf"
                />
              </div>
              
              <div className="textarea-wrapper">
                <textarea 
                  rows="1"
                  placeholder="Message Gemma..."
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = Math.min(e.target.scrollHeight, 200) + 'px';
                  }}
                  onKeyDown={handleKeyDown}
                />
              </div>
              
              <button 
                className="action-btn submit" 
                onClick={sendMessage}
                disabled={!input.trim() && attachments.length === 0}
              >
                <Send size={18} />
              </button>
            </div>
          </div>
          <div style={{ textAlign: 'center', fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '0.75rem' }}>
            Gemma 4 E4B is running locally. Content may be inaccurate.
          </div>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ChatApp />
    </ErrorBoundary>
  );
}
