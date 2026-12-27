import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import {
  addDoc, arrayUnion, collection, deleteDoc, doc, getDoc, getDocs, increment, limit, onSnapshot,
  orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc, where,
} from 'firebase/firestore';
import { auth, db, googleProvider } from './firebase.js';

const UPI_ID = 'shubhan121b@oksbi';
const PLANS = [
  { id: 'free', name: 'Free', price: 0, label: 'Free', ms: 0, perks: ['Random text & video chat', 'Add friends & DMs', 'Report & block'] },
  { id: 'trial', name: 'Filter Pass', price: 10, label: '12 hours', ms: 12 * 3600e3, perks: ['Male / Female gender filter for 12 hours'] },
  { id: 'plus15', name: 'Plus', price: 300, label: '15 days', ms: 15 * 864e5, tick: 'blue', perks: ['Gender filter', 'Blue tick ✓', 'Send images in chat', 'Custom profile picture'] },
  { id: 'plus30', name: 'Plus', price: 500, label: '30 days', ms: 30 * 864e5, tick: 'blue', perks: ['Gender filter', 'Blue tick ✓', 'Send images in chat', 'Custom profile picture'] },
  { id: 'gold', name: 'Gold', price: 2000, label: '1 year', ms: 365 * 864e5, tick: 'gold', perks: ['Gender filter', 'Golden tick ✓', 'Send images in chat', 'Custom profile picture', 'Best value'] },
];
const planById = (id) => PLANS.find((x) => x.id === id) || PLANS[0];
const REPORT_REASONS = ['Spam', 'Abuse / harassment', 'Sexual / 18+ content', 'Minor safety concern', 'Scam / fraud', 'Other'];
const EMOJIS = ['😊', '😂', '❤️', '👍', '🔥', '😮', '👋', '🙏'];
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };
// Add a TURN server before public launch — STUN alone fails on some networks.

const isPremium = (p) => p && p.plan && p.plan !== 'free' &&
  (!p.planExpiresAt || new Date(p.planExpiresAt).getTime() > Date.now());
const canPhoto = (p) => isPremium(p) && ['plus15', 'plus30', 'gold'].includes(p.plan);
function Tick({ plan }) {
  const t = planById(plan).tick;
  if (!t) return null;
  return <span className={'tick ' + t} title={t === 'gold' ? 'Gold member' : 'Verified member'}>✓</span>;
}
const ageFrom = (dob) => {
  const d = new Date(dob), n = new Date();
  let a = n.getFullYear() - d.getFullYear();
  if (n < new Date(n.getFullYear(), d.getMonth(), d.getDate())) a--;
  return a;
};
const fmtTime = (ts) => ts?.toDate ? ts.toDate().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '';
const handle = (p) => '@' + (p?.username || (p?.displayName || 'stranger').replace(/\s+/g, '_').toLowerCase());

// Resize an image file to a small JPEG data-URL (stored in Firestore).
// Profile pics: 256px. Chat photos: 800px. Keeps docs well under the 1MB limit.
function resizeImage(file, maxPx, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function Avatar({ src, name, size = 44, ring }) {
  const initial = (name || '?').trim()[0]?.toUpperCase() || '?';
  return src
    ? <img className="avatar" src={src} alt={name || ''} style={{ width: size, height: size, ...(ring ? { boxShadow: `0 0 0 3px ${ring}` } : {}) }} />
    : <span className="avatar avatar-fallback" style={{ width: size, height: size, fontSize: size * 0.42, ...(ring ? { boxShadow: `0 0 0 3px ${ring}` } : {}) }}>{initial}</span>;
}

const NAV = [
  ['chat', '💬', 'Chat'], ['dms', '✉️', 'DMs'], ['history', '🕘', 'History'],
  ['people', '👥', 'People'], ['you', '👤', 'You'],
];

export default function App({ adminOnly = false }) {
  const [user, setUser] = useState(undefined);
  const [profile, setProfile] = useState(undefined);
  const [view, setView] = useState('chat');
  const [session, setSession] = useState(null);
  const [searching, setSearching] = useState(false);
  const [settings, setSettings] = useState({ mode: 'text', wantGender: 'any', interest: '' });
  const [notice, setNotice] = useState('');
  const queueUnsub = useRef(null);

  useEffect(() => onAuthStateChanged(auth, setUser), []);
  // Refresh reconnect: restore the same chat after a page reload.
  useEffect(() => {
    if (!profile || session) return;
    const saved = localStorage.getItem('strangely-session');
    if (!saved) return;
    (async () => {
      try {
        const { id } = JSON.parse(saved);
        const snap = await getDoc(doc(db, 'sessions', id));
        const d = snap.data();
        if (snap.exists() && d.status === 'active' && d.participants?.includes(profile.uid)) {
          setSession({ id, mode: d.mode, isCaller: d.caller === profile.uid });
          setView('chat');
        } else localStorage.removeItem('strangely-session');
      } catch { localStorage.removeItem('strangely-session'); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.uid]);
  useEffect(() => {
    if (session) localStorage.setItem('strangely-session', JSON.stringify({ id: session.id }));
  }, [session]);
  useEffect(() => {
    if (!user) { setProfile(user === null ? null : undefined); return; }
    return onSnapshot(doc(db, 'users', user.uid),
      (s) => setProfile(s.exists() ? { uid: user.uid, ...s.data() } : null), () => setProfile(null));
  }, [user]);

  const flash = (m) => { setNotice(m); setTimeout(() => setNotice(''), 4500); };
  const googleLogin = () => signInWithPopup(auth, googleProvider).catch((e) => flash(e.message.replace('Firebase: ', '')));

  async function cancelSearch() {
    queueUnsub.current?.(); queueUnsub.current = null; setSearching(false);
    if (user) await deleteDoc(doc(db, 'queue', user.uid)).catch(() => {});
  }

  async function startSearch(next = settings) {
    if (!profile) return;
    if (profile.banned) return flash('Your account is banned.');
    if (next.wantGender !== 'any' && !isPremium(profile)) { setView('premium'); return flash('Gender filter is a Premium feature 👑'); }
    setSession(null); setView('chat'); setSearching(true);
    const blocked = profile.blocked || [];
    try {
      const snap = await getDocs(query(collection(db, 'queue'), where('mode', '==', next.mode), limit(40)));
      const candidates = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .filter((c) => c.uid !== user.uid && c.status === 'waiting' && !blocked.includes(c.uid))
        .filter((c) => next.wantGender === 'any' || c.gender === next.wantGender)
        .filter((c) => !c.wantGender || c.wantGender === 'any' || c.wantGender === profile.gender)
        .sort((a, b) => (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
      for (const cand of candidates) {
        const sessionRef = doc(collection(db, 'sessions'));
        try {
          await runTransaction(db, async (tx) => {
            const q = await tx.get(doc(db, 'queue', cand.uid));
            if (!q.exists() || q.data().status !== 'waiting') throw new Error('taken');
            tx.update(doc(db, 'queue', cand.uid), { status: 'matched', matchedWith: user.uid, sessionId: sessionRef.id });
          });
          await setDoc(sessionRef, {
            participants: [user.uid, cand.uid], caller: user.uid, mode: next.mode, status: 'active',
            participantInfo: {
              [user.uid]: { name: profile.displayName, username: profile.username || '', photoURL: profile.photoURL || '', gender: profile.gender, plan: profile.plan || 'free', planExpiresAt: profile.planExpiresAt || null },
              [cand.uid]: { name: cand.name, username: cand.username || '', photoURL: cand.photoURL || '', gender: cand.gender, plan: cand.plan || 'free', planExpiresAt: cand.planExpiresAt || null },
            },
            createdAt: serverTimestamp(), endedAt: null,
          });
          setSearching(false);
          setSession({ id: sessionRef.id, mode: next.mode, isCaller: true });
          return;
        } catch { /* claimed by someone else */ }
      }
      await setDoc(doc(db, 'queue', user.uid), {
        uid: user.uid, name: profile.displayName, username: profile.username || '', photoURL: profile.photoURL || '',
        gender: profile.gender, plan: profile.plan || 'free', mode: next.mode,
        wantGender: next.wantGender, interest: next.interest || '',
        status: 'waiting', sessionId: null, createdAt: serverTimestamp(),
      });
      queueUnsub.current?.();
      queueUnsub.current = onSnapshot(doc(db, 'queue', user.uid), (s) => {
        const d = s.data();
        if (d?.status === 'matched' && d.sessionId) {
          queueUnsub.current?.(); queueUnsub.current = null; setSearching(false);
          setSession({ id: d.sessionId, mode: next.mode, isCaller: false });
          deleteDoc(doc(db, 'queue', user.uid)).catch(() => {});
        }
      });
    } catch (e) {
      setSearching(false);
      flash('Matching failed. Is Firestore created and are rules deployed? (' + e.code + ')');
    }
  }

  if (user === undefined || (user && profile === undefined))
    return <div className="center-page"><div className="logo big">Strange<span>ly</span></div><p className="muted">Loading…</p></div>;
  if (!user) return <Landing onLogin={googleLogin} notice={notice} adminOnly={adminOnly} />;
  if (!profile) return <ProfileSetup user={user} flash={flash} notice={notice} />;
  if (profile.banned) return (
    <div className="center-page"><div className="logo big">Strange<span>ly</span></div>
      <div className="glass card narrow"><h2>Account banned</h2><p className="muted">This account was banned for breaking the community rules.</p>
      <button className="btn ghost" onClick={() => signOut(auth)}>Log out</button></div></div>
  );

  // ---- Admin subdomain / /admin : admin panel only ----
  if (adminOnly) {
    if (profile.role !== 'admin') return (
      <div className="center-page"><div className="logo big">Strange<span>ly</span> <span className="admin-tag">ADMIN</span></div>
        <div className="glass card narrow"><h2>Access denied</h2>
        <p className="muted">You are signed in as {profile.email}, but this account is not an admin. Set <code>role: "admin"</code> on your user document in Firestore.</p>
        <button className="btn ghost" onClick={() => signOut(auth)}>Log out</button></div></div>
    );
    return (
      <div className="admin-shell">
        {notice && <div className="notice">{notice}</div>}
        <header className="admin-top">
          <div className="logo">Strange<span>ly</span> <span className="admin-tag">ADMIN</span></div>
          <div className="row center-y"><Avatar src={profile.photoURL} name={profile.displayName} size={34} />
            <b>{handle(profile)}</b>
            <button className="btn small ghost" onClick={() => signOut(auth)}>Log out</button></div>
        </header>
        <Admin me={profile} flash={flash} />
      </div>
    );
  }


  return (
    <div className="app-shell">
      {notice && <div className="notice">{notice}</div>}
      <aside className="sidebar glass">
        <div className="logo">Strange<span>ly</span></div>
        <nav className="side-nav">
          {NAV.map(([v, icon, label]) => (
            <button key={v} className={view === v ? 'side-item active' : 'side-item'} onClick={() => setView(v)}>
              <span className="side-icon">{icon}</span>{label}
            </button>
          ))}
          <button className={view === 'premium' ? 'side-item premium active' : 'side-item premium'} onClick={() => setView('premium')}>
            <span className="side-icon">👑</span>{isPremium(profile) ? 'Premium ✓' : 'Get Premium'}
          </button>
          {profile.role === 'admin' && (
            <a className="side-item" href="/admin"><span className="side-icon">🛡️</span>Admin panel</a>
          )}
        </nav>
        <div className="side-user" onClick={() => setView('you')}>
          <Avatar src={profile.photoURL} name={profile.displayName} size={42} />
          <div className="side-user-meta">
            <b>{profile.displayName}</b>
            <span className="muted small">{handle(profile)} <Tick plan={isPremium(profile) ? profile.plan : 'free'} /> · {isPremium(profile) ? planById(profile.plan).name : 'Free'}</span>
          </div>
          <span className="online-dot" />
        </div>
      </aside>

      <main className={view === 'chat' && session ? 'main-area in-chat' : 'main-area'}>
        {view === 'chat' && !session && (
          <Home profile={profile} settings={settings} setSettings={setSettings} searching={searching}
            onStart={() => startSearch()} onCancel={cancelSearch} goPremium={() => setView('premium')} />
        )}
        {session && (
          <div style={{ display: view === 'chat' ? 'contents' : 'none' }}>
            <ChatRoom key={session.id} session={session} me={profile} flash={flash}
              goPremium={() => setView('premium')} onNavigate={(v) => setView(v)}
              onLeave={() => { localStorage.removeItem('strangely-session'); setSession(null); }} onNext={() => startSearch()} />
          </div>
        )}
        {view === 'dms' && <DMs me={profile} flash={flash} />}
        {view === 'people' && <People me={profile} flash={flash} goDMs={() => setView('dms')} />}
        {view === 'history' && <History me={profile} flash={flash} />}
        {view === 'you' && <You me={profile} flash={flash} goPremium={() => setView('premium')}
          onLogout={async () => { await cancelSearch(); signOut(auth); }} />}
        {view === 'premium' && <Premium me={profile} flash={flash} goChat={() => setView('chat')} />}
      </main>

      {!(view === 'chat' && session) && (
      <nav className="bottom-nav glass">
        {NAV.map(([v, icon, label]) => (
          <button key={v} className={view === v ? 'bottom-item active' : 'bottom-item'} onClick={() => setView(v)}>
            <span>{icon}</span>{label}
          </button>
        ))}
      </nav>
      )}
    </div>
  );
}

/* ---------------- Landing page ---------------- */
function Landing({ onLogin, notice, adminOnly }) {
  return (
    <div className="landing">
      {notice && <div className="notice">{notice}</div>}
      <header className="landing-top">
        <div className="logo">Strange<span>ly</span>{adminOnly && <> <span className="admin-tag">ADMIN</span></>}</div>
        <button className="btn primary" onClick={onLogin}>Continue with Google</button>
      </header>
      <section className="hero">
        <div className="hero-copy">
          <span className="pill">18+ · Accounts required · Safer random chat</span>
          <h1>Meet someone new,<br /><span className="sky-text">right now.</span></h1>
          <p className="muted big-text">Random text & video chat with real, signed-in people. Skip anytime,
            add the good ones as friends, and keep the conversation going in DMs.</p>
          <button className="btn google-btn" onClick={onLogin}>
            <span className="g-mark">G</span> Continue with Google
          </button>
          <p className="muted small">Free forever · Profile picture included · No password to remember</p>
        </div>
        <div className="hero-phone glass">
          <div className="phone-head"><Avatar name="A" size={36} /><b>@Arjun</b><span className="muted">›</span>
            <span className="phone-actions">⚑ <span className="red-x">✕</span></span></div>
          <div className="match-hero small">
            <div className="match-avatars">
              <Avatar name="S" size={92} ring="#fff" />
              <Avatar name="A" size={92} ring="#fff" />
              <span className="bubble bubble-dots">•••</span><span className="bubble bubble-wave">👋</span>
            </div>
            <h2>Match found!</h2>
            <p className="muted">You are now chatting with <b className="sky-text">@Arjun</b>. Say hi!</p>
          </div>
          <div className="composer-demo">
            <span className="skip-btn">SKIP</span>
            <span className="message-pill">＋&nbsp; Message <span>😊</span></span>
            <span className="gif-btn">GIF</span>
          </div>
        </div>
      </section>
      <section className="landing-grid">
        <div className="glass card"><h3>💬 Text & 📹 Video</h3><p className="muted">One tap to match. Video is peer-to-peer and never recorded.</p></div>
        <div className="glass card"><h3>👑 Premium filters</h3><p className="muted">Premium members choose Male / Female preference and share photos in chat.</p></div>
        <div className="glass card"><h3>👥 Friends & DMs</h3><p className="muted">Good chat? Add them as a friend and talk again anytime.</p></div>
        <div className="glass card"><h3>🛡️ Report & block</h3><p className="muted">Spam, abuse and 18+ content get reported, reviewed and banned.</p></div>
      </section>
      <section className="seo-section glass card">
        <h2>Talk to strangers online — random chat, made safer</h2>
        <p className="muted">Strangely is a <b>stranger chat app</b> where you can <b>talk to strangers online</b> through
          random <b>text chat</b> or <b>video chat</b>. Tap Start and you are matched with a new person instantly —
          chat, laugh, and tap <b>Skip</b> anytime to meet someone else. Unlike old anonymous chat sites,
          everyone on Strangely signs in with Google, so spam, abuse and 18+ content can be reported,
          reviewed and banned.</p>
        <h3>How random stranger chat works</h3>
        <ol className="muted seo-list">
          <li>Sign in with Google and create your profile with a picture and interests.</li>
          <li>Choose text chat or video chat, then tap <b>START</b> to match with a stranger.</li>
          <li>Chat freely, send emoji, and skip to the next person whenever you like.</li>
          <li>Good conversation? <b>Add them as a friend</b> and continue in private DMs.</li>
        </ol>
        <h3>Looking for an Omegle alternative?</h3>
        <p className="muted">If you miss classic random chat, Strangely gives you the same one-tap
          <b> chat with strangers</b> experience — plus profile pictures, friends, DMs, chat history,
          a Premium male/female gender filter, photo sharing, and real moderation.
          Strangely is an independent chat app and is not affiliated with Omegle.</p>
      </section>

      <section className="seo-section glass card">
        <h2>Stranger chat FAQ</h2>
        {[
          ['How can I talk to strangers online?',
           'Sign in with Google on Strangely, create your profile, and tap Start. You are matched randomly with a stranger for text or video chat.'],
          ['Is this stranger chat app free?',
           'Yes — random text chat, video chat, profile picture, friends and DMs are free. Premium adds the male/female gender filter and photo sharing.'],
          ['Can I make friends while chatting with strangers?',
           'Yes. Send a friend request during any chat; if they accept, you can keep talking privately in DMs.'],
          ['Is video chat with strangers recorded?',
           'No. Video is peer-to-peer and is never recorded or stored. Text chats can be reviewed only after a report, to keep the community safe.'],
          ['Who can use Strangely?',
           'Adults only (18+). Every account is verified by date of birth at sign-up, and abuse, spam or sexual content gets accounts banned.'],
        ].map(([q, a]) => (
          <details key={q} className="faq-item"><summary>{q}</summary><p className="muted">{a}</p></details>
        ))}
      </section>
      <footer className="footer">Strangely — talk to strangers online · 18+ only · Be kind · Never share passwords, OTPs or money with strangers</footer>
    </div>
  );
}

/* ---------------- Profile setup ---------------- */
function ProfileSetup({ user, flash, notice }) {
  const [name, setName] = useState(user.displayName || '');
  const [username, setUsername] = useState((user.email || '').split('@')[0].replace(/[^a-z0-9_]/gi, '').toLowerCase());
  const [gender, setGender] = useState('male');
  const [dob, setDob] = useState('');
  const [interests, setInterests] = useState('');
  const [photo, setPhoto] = useState(user.photoURL || '');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);

  async function pickPhoto(e) {
    const file = e.target.files?.[0]; if (!file) return;
    if (!canPhoto(me)) { flash('Custom profile picture is a Plus/Gold feature 👑'); return goPremium(); }
    try { setPhoto(await resizeImage(file, 256)); } catch { flash('Could not read that image.'); }
  }
  async function submit(e) {
    e.preventDefault();
    if (!dob || ageFrom(dob) < 18) return flash('Strangely is strictly 18+. You must be 18 or older.');
    if (!agree) return flash('Please accept the community rules.');
    setBusy(true);
    try {
      await setDoc(doc(db, 'users', user.uid), {
        displayName: name.trim() || 'Stranger',
        username: username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '') || 'user_' + user.uid.slice(0, 6),
        email: user.email || '', gender, dob, photoURL: photo,
        interests: interests.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6),
        status: 'online', role: 'user', plan: 'free', planExpiresAt: null, banned: false, blocked: [],
        createdAt: serverTimestamp(), lastSeen: serverTimestamp(),
      });
    } catch (err) { flash('Could not save profile: ' + err.code); setBusy(false); }
  }
  return (
    <div className="center-page">
      <div className="logo big">Strange<span>ly</span></div>
      {notice && <div className="notice">{notice}</div>}
      <form className="glass card narrow" onSubmit={submit}>
        <h2>Create your profile</h2>
        <div className="photo-picker">
          <Avatar src={photo} name={name} size={88} ring="#bae6fd" />
          <span className="muted small">Google photo used. Custom profile picture is a Plus/Gold feature.</span>
        </div>
        <label>Display name<input required maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" /></label>
        <label>Username<input required maxLength={20} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="cool_name" /></label>
        <label>I am
          <select value={gender} onChange={(e) => setGender(e.target.value)}>
            <option value="male">Male</option><option value="female">Female</option><option value="other">Other</option>
          </select></label>
        <label>Date of birth<input type="date" required value={dob} onChange={(e) => setDob(e.target.value)} /></label>
        <label>Interests (comma separated)<input value={interests} onChange={(e) => setInterests(e.target.value)} placeholder="cooking, programming, photography" /></label>
        <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          I am 18+ and I agree: no abuse, no sexual/18+ content, no spam or scams. Text chats may be reviewed after a report; video is never recorded.</label>
        <button className="btn primary full huge" disabled={busy}>{busy ? 'Saving…' : 'Start chatting'}</button>
      </form>
    </div>
  );
}

/* ---------------- Home / start ---------------- */
function Home({ profile, settings, setSettings, searching, onStart, onCancel, goPremium }) {
  const premium = isPremium(profile);
  return (
    <div className="page">
      <h1 className="page-title">Talk to a stranger, <span className="sky-text">right now.</span></h1>
      <p className="muted">Hi {profile.displayName} 👋 — random text or video chat with signed-in 18+ members.</p>
      <div className="glass card controls">
        <div className="seg">
          {['text', 'video'].map((m) => (
            <button key={m} className={settings.mode === m ? 'seg-btn active' : 'seg-btn'}
              onClick={() => setSettings({ ...settings, mode: m })}>{m === 'text' ? '💬 Text chat' : '📹 Video chat'}</button>
          ))}
        </div>
        <label>Gender preference {premium ? '👑' : ''}
          <select value={settings.wantGender} onChange={(e) => {
            if (e.target.value !== 'any' && !premium) return goPremium();
            setSettings({ ...settings, wantGender: e.target.value });
          }}>
            <option value="any">Anyone (Free)</option>
            <option value="female">Female {premium ? '' : '👑 Premium'}</option>
            <option value="male">Male {premium ? '' : '👑 Premium'}</option>
          </select></label>
        <label>Interest (optional)
          <input maxLength={30} placeholder="music, cricket, movies…" value={settings.interest}
            onChange={(e) => setSettings({ ...settings, interest: e.target.value })} /></label>
        {!searching
          ? <button className="btn start-btn full" onClick={onStart}>START</button>
          : <>
              <div className="searching"><span className="pulse" /> Finding someone for you…</div>
              <button className="btn danger full" onClick={onCancel}>Cancel search</button>
            </>}
        {!premium && (
          <div className="premium-upsell" onClick={goPremium}>
            <span className="crown">👑</span>
            <div><b>Premium</b><div className="muted small">Set a gender preference and share photos in chat.</div></div>
            <button className="btn gold small">Get Premium</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Chat room ---------------- */
function ChatRoom({ session, me, onLeave, onNext, flash, goPremium, onNavigate }) {
  const [data, setData] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [details, setDetails] = useState('');
  const [friendSent, setFriendSent] = useState(false);
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const localRef = useRef(null); const remoteRef = useRef(null);
  const pcRef = useRef(null); const streamRef = useRef(null); const startedRef = useRef(false);
  const scrollRef = useRef(null); const photoInputRef = useRef(null);

  const otherUid = data?.participants?.find((u) => u !== me.uid);
  const other = otherUid ? data.participantInfo?.[otherUid] : null;
  const ended = data?.status === 'ended';
  const premium = isPremium(me);

  useEffect(() => onSnapshot(doc(db, 'sessions', session.id), (s) => setData(s.exists() ? s.data() : null)), [session.id]);
  useEffect(() => onSnapshot(
    query(collection(db, 'sessions', session.id, 'messages'), orderBy('createdAt', 'asc'), limit(200)),
    (s) => setMessages(s.docs.map((d) => ({ id: d.id, ...d.data() })))), [session.id]);
  useEffect(() => { scrollRef.current?.scrollTo({ top: 1e9 }); }, [messages, ended]);
  // Ticks: recipient marks delivered, then seen when chat is on screen.
  useEffect(() => {
    messages.forEach((m) => {
      if (m.sender === me.uid) return;
      const ref = doc(db, 'sessions', session.id, 'messages', m.id);
      if (!m.deliveredAt) updateDoc(ref, { deliveredAt: Date.now() }).catch(() => {});
      if (!m.seenAt && document.visibilityState === 'visible') {
        updateDoc(ref, { seenAt: Date.now(), deliveredAt: m.deliveredAt || Date.now() }).catch(() => {});
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  useEffect(() => {
    if (session.mode !== 'video' || startedRef.current) return;
    startedRef.current = true;
    let unsubs = [];
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        streamRef.current = stream;
        if (localRef.current) localRef.current.srcObject = stream;
        const pc = new RTCPeerConnection(ICE); pcRef.current = pc;
        stream.getTracks().forEach((t) => pc.addTrack(t, stream));
        pc.ontrack = (e) => { if (remoteRef.current) remoteRef.current.srcObject = e.streams[0]; };
        const myCand = collection(db, 'sessions', session.id, session.isCaller ? 'callerCandidates' : 'calleeCandidates');
        const theirCand = collection(db, 'sessions', session.id, session.isCaller ? 'calleeCandidates' : 'callerCandidates');
        pc.onicecandidate = (e) => { if (e.candidate) addDoc(myCand, e.candidate.toJSON()).catch(() => {}); };
        unsubs.push(onSnapshot(theirCand, (s) => s.docChanges().forEach((c) => {
          if (c.type === 'added') pc.addIceCandidate(new RTCIceCandidate(c.doc.data())).catch(() => {});
        })));
        const sRef = doc(db, 'sessions', session.id);
        if (session.isCaller) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await updateDoc(sRef, { offer: { type: offer.type, sdp: offer.sdp } });
          unsubs.push(onSnapshot(sRef, async (s) => {
            const d = s.data();
            if (d?.answer && !pc.currentRemoteDescription) await pc.setRemoteDescription(new RTCSessionDescription(d.answer)).catch(() => {});
          }));
        } else {
          unsubs.push(onSnapshot(sRef, async (s) => {
            const d = s.data();
            if (d?.offer && !pc.currentRemoteDescription) {
              await pc.setRemoteDescription(new RTCSessionDescription(d.offer));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await updateDoc(sRef, { answer: { type: answer.type, sdp: answer.sdp } });
            }
          }));
        }
      } catch { flash('Camera/mic permission denied. Allow access, or use text chat.'); }
    })();
    return () => { unsubs.forEach((u) => u()); streamRef.current?.getTracks().forEach((t) => t.stop()); pcRef.current?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  async function send(e) {
    e?.preventDefault();
    const body = text.trim(); if (!body || ended) return;
    setText(''); setShowEmoji(false);
    await addDoc(collection(db, 'sessions', session.id, 'messages'), {
      sender: me.uid, senderName: me.displayName, body: body.slice(0, 1000), createdAt: serverTimestamp(),
    }).catch(() => flash('Message failed to send.'));
  }
  async function sendPhoto(e) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file || ended) return;
    if (!canPhoto(me)) return goPremium();
    try {
      const image = await resizeImage(file, 800, 0.75);
      await addDoc(collection(db, 'sessions', session.id, 'messages'), {
        sender: me.uid, senderName: me.displayName, body: '', image, createdAt: serverTimestamp(),
      });
    } catch { flash('Photo failed to send.'); }
  }
  const endChat = () => updateDoc(doc(db, 'sessions', session.id),
    { status: 'ended', endedBy: me.uid, endedAt: serverTimestamp() }).catch(() => {});
  async function addFriend() {
    if (!otherUid) return;
    await setDoc(doc(db, 'friendRequests', `${me.uid}_${otherUid}`), {
      from: me.uid, fromName: me.displayName, fromUsername: me.username || '', fromPhoto: me.photoURL || '',
      to: otherUid, toName: other?.name || 'Stranger', status: 'pending', createdAt: serverTimestamp(),
    }, { merge: true });
    setFriendSent(true); flash('Friend request sent.');
  }
  async function submitReport(blockToo) {
    await addDoc(collection(db, 'reports'), {
      reporter: me.uid, reporterName: me.displayName, reported: otherUid, reportedName: other?.name || '',
      sessionId: session.id, reason, details: details.slice(0, 500), status: 'open', createdAt: serverTimestamp(),
    });
    if (blockToo && otherUid) await updateDoc(doc(db, 'users', me.uid), { blocked: arrayUnion(otherUid) }).catch(() => {});
    setReportOpen(false); flash('Report sent to admin. Thank you.');
    await endChat(); onNext();
  }

  return (
    <div className="chat-page">
      <div className="chat-top glass">
        <button className="icon-btn hamburger" title="Menu" onClick={() => setDrawer(true)}>☰</button>
        <Avatar src={other?.photoURL} name={other?.name} size={40} />
        <div className="chat-top-meta">
          <b>{other ? handle(other) : 'Connecting…'} {other && isPremium(other) && <Tick plan={other.plan} />}</b>
          <span className="muted small">{ended ? 'Chat ended' : other ? `${other.gender}${isPremium(other) ? ' · ' + planById(other.plan).name : ''}` : ''}</span>
        </div>
        <button className="btn small ghost add-friend-btn" disabled={!otherUid || friendSent} onClick={addFriend}>
          {friendSent ? 'Request sent ✓' : '👤＋ Add friend'}</button>
        <button className="icon-btn" title="Report" disabled={!otherUid} onClick={() => setReportOpen(true)}>⚑</button>
      </div>

      {drawer && (
        <div className="drawer-bg" onClick={() => setDrawer(false)}>
          <aside className="drawer glass" onClick={(e) => e.stopPropagation()}>
            <div className="logo">Strange<span>ly</span></div>
            {NAV.map(([v, icon, label]) => (
              <button key={v} className="drawer-item" onClick={() => {
                setDrawer(false);
                onNavigate(v);
              }}><span>{icon}</span>{label}</button>
            ))}
            <button className="drawer-item" onClick={() => { setDrawer(false); goPremium(); }}>
              <span>👑</span>Premium</button>
            {me.role === 'admin' && (
              <a className="drawer-item" href="/admin"><span>🛡️</span>Admin</a>
            )}
          </aside>
        </div>
      )}

      <div className="messages" ref={scrollRef}>
        <div className="match-hero">
          <div className="match-avatars">
            <Avatar src={me.photoURL} name={me.displayName} size={62} ring="#fff" />
            <Avatar src={other?.photoURL} name={other?.name} size={62} ring="#fff" />
            <span className="bubble bubble-dots">•••</span><span className="bubble bubble-wave">👋</span>
          </div>
          <h2>Match found!</h2>
          <p className="muted">You are now chatting with <b className="sky-text">{other ? handle(other) : '…'}</b>. Say hi!</p>
        </div>

        {session.mode === 'video' && (
          <div className="video-wrap">
            <video ref={remoteRef} autoPlay playsInline className="remote-video" />
            <video ref={localRef} autoPlay playsInline muted className="local-video" />
            <div className="video-controls">
              <button className="btn small ghost" onClick={() => { streamRef.current?.getAudioTracks().forEach((t) => { t.enabled = muted; }); setMuted(!muted); }}>{muted ? 'Unmute' : 'Mute'}</button>
              <button className="btn small ghost" onClick={() => { streamRef.current?.getVideoTracks().forEach((t) => { t.enabled = camOff; }); setCamOff(!camOff); }}>{camOff ? 'Camera on' : 'Camera off'}</button>
            </div>
          </div>
        )}

        {!premium && (
          <div className="premium-upsell in-chat" onClick={goPremium}>
            <span className="crown">👑</span>
            <div><b>Strangely Premium</b>
              <div className="muted small">Premium lets you set a gender preference and share photos.</div></div>
            <button className="btn gold small">👑 Get Premium</button>
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={m.sender === me.uid ? 'msg mine' : 'msg theirs'}>
            {m.image && <img className="msg-photo" src={m.image} alt="Shared photo" />}
            {m.body}
            {m.sender === me.uid && (
              <span className={'msg-tick' + (m.seenAt ? ' seen' : '')}>
                {m.deliveredAt || m.seenAt ? '✓✓' : '✓'}
              </span>
            )}
          </div>
        ))}

        {ended && (
          <div className="glass card chat-ended">
            <div className="row center-y"><span className="ended-icon">👋</span>
              <div><b>Chat ended</b><div className="muted small">{other ? handle(other) : 'Stranger'} left the chat</div></div></div>
            <div className="row">
              <button className="btn ghost" disabled={!otherUid || friendSent} onClick={addFriend}>
                {friendSent ? 'Request sent ✓' : '👤＋ Add friend'}</button>
              <button className="btn ghost danger-text" disabled={!otherUid} onClick={() => setReportOpen(true)}>⚑ Report</button>
            </div>
          </div>
        )}
      </div>

      {showEmoji && (
        <div className="emoji-row glass">
          {EMOJIS.map((e) => <button key={e} onClick={() => setText(text + e)}>{e}</button>)}
        </div>
      )}
      <form className="composer" onSubmit={send}>
        {ended
          ? <button type="button" className="btn start-btn" onClick={onNext}>START</button>
          : <button type="button" className="btn skip-btn" onClick={async () => { await endChat(); onNext(); }}>SKIP</button>}
        <div className="message-pill-input">
          <button type="button" className="icon-btn" title={canPhoto(me) ? 'Share photo' : 'Photo sharing is Plus/Gold'}
            onClick={() => canPhoto(me) ? photoInputRef.current?.click() : goPremium()}>＋</button>
          <input value={text} disabled={ended} onChange={(e) => setText(e.target.value)}
            placeholder="Message" maxLength={1000} />
          <button type="button" className="icon-btn" onClick={() => setShowEmoji(!showEmoji)}>😊</button>
        </div>
        <input ref={photoInputRef} type="file" accept="image/*" hidden onChange={sendPhoto} />
        {text.trim()
          ? <button className="btn primary send-btn">Send</button>
          : <button type="button" className="gif-btn" onClick={() => setShowEmoji(!showEmoji)}>GIF</button>}
      </form>

      {reportOpen && (
        <div className="modal-bg" onClick={() => setReportOpen(false)}>
          <div className="glass card modal" onClick={(e) => e.stopPropagation()}>
            <h3>Report {other ? handle(other) : 'this user'}</h3>
            <label>Reason
              <select value={reason} onChange={(e) => setReason(e.target.value)}>
                {REPORT_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select></label>
            <label>Details (optional)<textarea value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What happened?" /></label>
            <div className="row">
              <button className="btn ghost" onClick={() => setReportOpen(false)}>Cancel</button>
              <button className="btn primary" onClick={() => submitReport(false)}>Report & next</button>
              <button className="btn danger" onClick={() => submitReport(true)}>Report + block</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- DMs / People / History / You ---------------- */
function useFriends(me) {
  const [friends, setFriends] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, 'friendships'), where('participants', 'array-contains', me.uid)),
    (s) => setFriends(s.docs.map((d) => ({ id: d.id, ...d.data() })))), [me.uid]);
  return friends;
}

function DMs({ me }) {
  const friends = useFriends(me);
  const [active, setActive] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!active) return;
    return onSnapshot(query(collection(db, 'directChats', active.id, 'messages'), orderBy('createdAt', 'asc'), limit(200)),
      (s) => setMsgs(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
  }, [active]);
  async function send(e) {
    e.preventDefault(); if (!text.trim() || !active) return;
    const body = text.trim(); setText('');
    await addDoc(collection(db, 'directChats', active.id, 'messages'), {
      sender: me.uid, senderName: me.displayName, body: body.slice(0, 1000), createdAt: serverTimestamp(),
    });
  }
  return (
    <div className="page">
      <h1 className="page-title">DMs</h1>
      <div className="friends-grid">
        <div className="glass card">
          <h3>Friends ({friends.length})</h3>
          {friends.length === 0 && <p className="muted">No friends yet. During a good chat, tap “Add friend”.</p>}
          {friends.map((f) => {
            const otherUid = f.participants.find((u) => u !== me.uid);
            return <button key={f.id} className={active?.id === f.id ? 'friend-row active' : 'friend-row'} onClick={() => setActive(f)}>
              <Avatar src={f.photos?.[otherUid]} name={f.names?.[otherUid]} size={38} />
              <span>{f.names?.[otherUid] || 'Friend'}</span></button>;
          })}
        </div>
        <div className="glass card">
          {!active ? <p className="muted">Select a friend to chat.</p> : <>
            <h3>{active.names?.[active.participants.find((u) => u !== me.uid)]}</h3>
            <div className="messages dm-messages">
              {msgs.map((m) => <div key={m.id} className={m.sender === me.uid ? 'msg mine' : 'msg theirs'}>{m.body}</div>)}
              {msgs.length === 0 && <p className="muted small">No messages yet — say hi.</p>}
            </div>
            <form className="composer flat" onSubmit={send}>
              <div className="message-pill-input"><input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message…" /></div>
              <button className="btn primary">Send</button>
            </form>
          </>}
        </div>
      </div>
    </div>
  );
}

function People({ me, flash, goDMs }) {
  const [requests, setRequests] = useState([]);
  const friends = useFriends(me);
  useEffect(() => onSnapshot(query(collection(db, 'friendRequests'), where('to', '==', me.uid), where('status', '==', 'pending')),
    (s) => setRequests(s.docs.map((d) => ({ id: d.id, ...d.data() })))), [me.uid]);
  async function accept(r) {
    const pair = [me.uid, r.from].sort();
    await setDoc(doc(db, 'friendships', pair.join('_')), {
      participants: pair,
      names: { [me.uid]: me.displayName, [r.from]: r.fromName },
      photos: { [me.uid]: me.photoURL || '', [r.from]: r.fromPhoto || '' },
      createdAt: serverTimestamp(),
    }, { merge: true });
    await updateDoc(doc(db, 'friendRequests', r.id), { status: 'accepted' });
    flash('Friend added 🎉');
  }
  return (
    <div className="page">
      <h1 className="page-title">People</h1>
      <div className="glass card">
        <h3>Friend requests ({requests.length})</h3>
        {requests.length === 0 && <p className="muted">No pending requests.</p>}
        {requests.map((r) => (
          <div key={r.id} className="list-row">
            <span className="row center-y"><Avatar src={r.fromPhoto} name={r.fromName} size={40} />
              <span><b>{r.fromName}</b> <span className="muted small">@{r.fromUsername || ''}</span></span></span>
            <span className="row">
              <button className="btn small primary" onClick={() => accept(r)}>Accept</button>
              <button className="btn small ghost" onClick={() => updateDoc(doc(db, 'friendRequests', r.id), { status: 'declined' })}>Decline</button>
            </span>
          </div>
        ))}
      </div>
      <div className="glass card">
        <h3>Your friends ({friends.length})</h3>
        {friends.length === 0 && <p className="muted">Friends you add from stranger chats will appear here.</p>}
        {friends.map((f) => {
          const otherUid = f.participants.find((u) => u !== me.uid);
          return <div key={f.id} className="list-row">
            <span className="row center-y"><Avatar src={f.photos?.[otherUid]} name={f.names?.[otherUid]} size={40} />
              <b>{f.names?.[otherUid] || 'Friend'}</b></span>
            <button className="btn small ghost" onClick={goDMs}>Message</button>
          </div>;
        })}
      </div>
    </div>
  );
}

function History({ me, flash }) {
  const [sent, setSent] = useState({});
  async function addFriend(otherUid, o) {
    await setDoc(doc(db, 'friendRequests', `${me.uid}_${otherUid}`), {
      from: me.uid, fromName: me.displayName, fromUsername: me.username || '', fromPhoto: me.photoURL || '',
      to: otherUid, toName: o?.name || 'Stranger', status: 'pending', createdAt: serverTimestamp(),
    }, { merge: true });
    setSent({ ...sent, [otherUid]: true });
    flash('Friend request sent.');
  }
  const [rows, setRows] = useState([]);
  useEffect(() => onSnapshot(query(collection(db, 'sessions'), where('participants', 'array-contains', me.uid), limit(50)),
    (s) => setRows(s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)))), [me.uid]);
  return (
    <div className="page">
      <h1 className="page-title">History</h1>
      <div className="glass card">
        {rows.length === 0 && <p className="muted">No chats yet. Your past stranger chats will appear here.</p>}
        {rows.map((r) => {
          const otherUid = r.participants.find((u) => u !== me.uid);
          const o = r.participantInfo?.[otherUid];
          return <div key={r.id} className="list-row">
            <span className="row center-y"><Avatar src={o?.photoURL} name={o?.name} size={40} />
              <span>{r.mode === 'video' ? '📹' : '💬'} <b>{o ? handle(o) : 'Stranger'}</b>
                <span className="muted small"> · {o?.gender || ''}</span></span></span>
            <span className="row center-y">
              <span className="muted small">{fmtTime(r.createdAt)} · {r.status}</span>
              <button className="btn small ghost" disabled={!otherUid || sent[otherUid]}
                onClick={() => addFriend(otherUid, o)}>
                {sent[otherUid] ? 'Request sent ✓' : '👤＋ Add friend'}</button>
            </span>
          </div>;
        })}
      </div>
    </div>
  );
}

function You({ me, flash, goPremium, onLogout }) {
  const [name, setName] = useState(me.displayName || '');
  const [username, setUsername] = useState(me.username || '');
  const [interests, setInterests] = useState((me.interests || []).join(', '));
  const [status, setStatus] = useState(me.status || 'online');
  const [editing, setEditing] = useState(false);
  const premium = isPremium(me);

  async function pickPhoto(e) {
    const file = e.target.files?.[0]; if (!file) return;
    try {
      const photoURL = await resizeImage(file, 256);
      await updateDoc(doc(db, 'users', me.uid), { photoURL });
      flash('Profile picture updated 📷');
    } catch { flash('Could not update picture.'); }
  }
  async function save(e) {
    e.preventDefault();
    await updateDoc(doc(db, 'users', me.uid), {
      displayName: name.trim() || me.displayName,
      username: username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '') || me.username,
      interests: interests.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 6),
      status,
    });
    setEditing(false); flash('Profile saved.');
  }
  return (
    <div className="page">
      <h1 className="page-title">You</h1>
      <div className="glass card profile-card">
        <div className="row center-y">
          <span className="avatar-wrap">
            <Avatar src={me.photoURL} name={me.displayName} size={76} ring="#bae6fd" />
            <span className={status === 'online' ? 'online-dot big' : 'online-dot big away'} />
          </span>
          <div>
            <h2 className="profile-name">{me.displayName}</h2>
            <div className="muted">{handle(me)} <Tick plan={premium ? me.plan : 'free'} /> · {premium ? planById(me.plan).name : 'Free'}</div>
          </div>
          <label className="btn small ghost file-btn">📷 Change photo{canPhoto(me) ? '' : ' 👑'}
            <input type="file" accept="image/*" hidden onChange={pickPhoto} /></label>
        </div>
        {(me.interests || []).length > 0 && (
          <div className="tag-row">{me.interests.map((t) => <span key={t} className="tag">{t}</span>)}</div>
        )}
        <div className="list-row">
          <span><b>Status</b><div className="muted small">{status === 'online' ? 'Online' : 'Away'}</div></span>
          <select className="status-select" value={status} onChange={async (e) => {
            setStatus(e.target.value);
            await updateDoc(doc(db, 'users', me.uid), { status: e.target.value });
          }}>
            <option value="online">🟢 Online</option><option value="away">🟡 Away</option>
          </select>
        </div>
        <button className="list-row action-row" onClick={() => setEditing(!editing)}>
          <span><span className="edit-icon">✏️</span> <b>Edit profile</b></span><span className="muted">›</span>
        </button>
        {editing && (
          <form onSubmit={save}>
            <label>Display name<input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} /></label>
            <label>Username<input value={username} maxLength={20} onChange={(e) => setUsername(e.target.value)} /></label>
            <label>Interests (comma separated)<input value={interests} onChange={(e) => setInterests(e.target.value)} /></label>
            <button className="btn primary full">Save profile</button>
          </form>
        )}
      </div>

      <div className="glass card premium-banner">
        <div><h3>{premium ? <>Subscription: {planById(me.plan).name} <Tick plan={me.plan} /></> : 'Upgrade to Premium 👑'}</h3>
          <p className="muted">{premium
            ? `${planById(me.plan).label} plan${me.planExpiresAt ? ' · valid until ' + new Date(me.planExpiresAt).toLocaleString('en-IN') : ''}`
            : 'Gender filter from ₹10 · Blue/golden tick, image sharing & custom profile picture.'}</p>
          <button className="btn gold" onClick={goPremium}>{premium ? 'Manage subscription' : 'Get Premium'}</button></div>
        <span className="big-crown">👑</span>
      </div>
      <div className="glass card">
        <div className="list-row"><span>📧 <b>{me.email}</b></span><span className="muted small">Google account</span></div>
        <div className="list-row"><span>🎂 <b>{me.dob}</b></span><span className="muted small">18+ verified by DOB</span></div>
        <button className="btn danger full" onClick={onLogout}>Log out</button>
      </div>
    </div>
  );
}

/* ---------------- Premium ---------------- */
function Premium({ me, flash, goChat }) {
  const premium = isPremium(me);
  const [coupon, setCoupon] = useState('');
  const [applied, setApplied] = useState(null); // {code, discount}
  const [paying, setPaying] = useState(null); // {plan, amount, paymentId}
  const [utr, setUtr] = useState('');
  const [cancelStep, setCancelStep] = useState(0);
  const [reactivateId, setReactivateId] = useState('');
  const cancelled = me.cancelledPlan;
  const cancelledValid = cancelled && cancelled.planExpiresAt > Date.now();

  async function cancelPlan() {
    if (cancelStep < 2) return setCancelStep(cancelStep + 1);
    try {
      await updateDoc(doc(db, 'users', me.uid), {
        plan: 'free', planExpiresAt: null,
        cancelledPlan: {
          plan: me.plan, planExpiresAt: me.planExpiresAt,
          paymentId: me.paymentId || null, cancelledAt: Date.now(),
        },
      });
      setCancelStep(0);
      flash('Subscription cancelled. Reactivate anytime with your transaction ID before expiry.');
    } catch { flash('Cancel failed. Try again.'); }
  }

  async function reactivate() {
    const code = reactivateId.trim();
    if (!cancelled) return;
    if (!cancelledValid) return flash('This subscription has expired. Please buy a new plan.');
    if (!cancelled.paymentId) return flash('No transaction ID linked to this subscription.');
    try {
      const pay = await getDoc(doc(db, 'payments', cancelled.paymentId));
      if (!pay.exists() || pay.data().utr !== code) {
        return flash('Wrong transaction ID. Only the original transaction ID can reactivate this plan.');
      }
      await updateDoc(doc(db, 'users', me.uid), {
        plan: cancelled.plan, planExpiresAt: cancelled.planExpiresAt,
        paymentId: cancelled.paymentId, cancelledPlan: null,
      });
      flash(`${planById(cancelled.plan).name} reactivated 🎉 Valid until ${new Date(cancelled.planExpiresAt).toLocaleString('en-IN')}`);
      goChat();
    } catch { flash('Reactivation failed. Try again.'); }
  }

  const priceFor = (plan) => applied
    ? Math.max(0, Math.round(plan.price * (100 - applied.discount) / 100)) : plan.price;

  async function applyCoupon() {
    const code = coupon.trim().toUpperCase();
    if (!code) return;
    try {
      const snap = await getDoc(doc(db, 'coupons', code));
      if (!snap.exists() || snap.data().active === false) return flash('Invalid coupon code.');
      const c = snap.data();
      if (c.maxUses && (c.usedCount || 0) >= c.maxUses) return flash('This coupon is fully used.');
      setApplied({ code, discount: c.discount });
      flash(`Coupon applied: ${c.discount}% OFF 🎉`);
    } catch { flash('Could not check coupon.'); }
  }

  async function buy(plan) {
    const amount = priceFor(plan);
    // 100% OFF coupon: activate instantly (enforced by Firestore rules).
    if (amount === 0 && applied?.discount === 100) {
      try {
        await updateDoc(doc(db, 'users', me.uid), {
          plan: plan.id,
          planExpiresAt: Date.now() + plan.ms,
          couponCode: applied.code,
        });
        await updateDoc(doc(db, 'coupons', applied.code), { usedCount: increment(1) }).catch(() => {});
        await addDoc(collection(db, 'payments'), {
          uid: me.uid, email: me.email, plan: plan.id, amount: 0, coupon: applied.code,
          status: 'pending', method: 'coupon-100', createdAt: serverTimestamp(),
        }).catch(() => {});
        flash(`${plan.name} activated 🎉`); goChat();
      } catch { flash('Coupon activation failed. Contact admin.'); }
      return;
    }
    const paymentRef = await addDoc(collection(db, 'payments'), {
      uid: me.uid, email: me.email, plan: plan.id, amount,
      coupon: applied?.code || null, discount: applied?.discount || 0,
      status: 'pending', method: 'upi', createdAt: serverTimestamp(),
    });
    const keyId = import.meta.env.VITE_RAZORPAY_KEY_ID;
    if (keyId) {
      // Gateway connected: payment confirms automatically via webhook.
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => {
        const rzp = new window.Razorpay({
          key: keyId, amount: amount * 100, currency: 'INR', name: 'Strangely',
          description: `${plan.name} — ${plan.label}`, prefill: { email: me.email },
          notes: { uid: me.uid, plan: plan.id, paymentDoc: paymentRef.id },
          handler: () => flash('Payment received. Premium activates automatically in a few seconds.'),
        });
        rzp.open();
      };
      document.body.appendChild(script);
      return;
    }
    // Direct UPI: show QR / intent link, user submits UTR, admin verifies.
    setPaying({ plan, amount, paymentId: paymentRef.id });
  }

  async function submitUtr() {
    const code = utr.trim();
    if (!paying) return;
    if (!/^\d{12}$/.test(code)) return flash('Enter the 12-digit UTR / transaction ID from your UPI app.');
    try {
      const dup = await getDocs(query(collection(db, 'payments'), where('utr', '==', code), limit(2)));
      if (dup.docs.some((d) => d.id !== paying.paymentId)) return flash('This transaction ID is already used.');
      await updateDoc(doc(db, 'payments', paying.paymentId), { utr: code, status: 'activated-utr' });
      await updateDoc(doc(db, 'users', me.uid), {
        plan: paying.plan.id,
        planExpiresAt: Date.now() + paying.plan.ms,
        paymentId: paying.paymentId,
      });
      flash(`${paying.plan.name} activated 🎉`);
      setPaying(null); setUtr('');
      goChat();
    } catch { flash('Activation failed. Check the transaction ID and try again.'); }
  }

  const upiLink = paying
    ? `upi://pay?pa=${UPI_ID}&pn=Strangely&am=${paying.amount}&cu=INR&tn=${encodeURIComponent('Strangely ' + paying.plan.name + ' ' + paying.plan.label)}`
    : '';

  return (
    <div className="page">
      <h1 className="page-title">Premium 👑</h1>
      <p className="muted">{premium
        ? <>You are on {planById(me.plan).name} <Tick plan={me.plan} />{me.planExpiresAt ? ' until ' + new Date(me.planExpiresAt).toLocaleString('en-IN') : ''}.</>
        : 'Gender filter from ₹10. Blue tick, image sharing & custom profile picture on Plus/Gold.'}</p>

      {premium && (
        <div className="glass card current-plan">
          <b>✅ Current subscription: {planById(me.plan).name} <Tick plan={me.plan} /></b>
          <div className="muted small">{planById(me.plan).label} plan{me.planExpiresAt ? ' · valid until ' + new Date(me.planExpiresAt).toLocaleString('en-IN') : ''}</div>
          <span className="row">
            <button className="btn primary" onClick={goChat}>Go to chat</button>
            {cancelStep === 0 && <button className="btn ghost danger-text" onClick={cancelPlan}>Cancel subscription</button>}
            {cancelStep === 1 && <button className="btn danger" onClick={cancelPlan}>Are you sure? Tap again to cancel</button>}
            {cancelStep === 2 && <button className="btn danger" onClick={cancelPlan}>Final confirm — cancel my plan</button>}
            {cancelStep > 0 && <button className="btn ghost" onClick={() => setCancelStep(0)}>Keep my plan</button>}
          </span>
          {cancelStep > 0 && <span className="muted small">Confirmation {cancelStep} of 3. You can reactivate later with your transaction ID until expiry.</span>}
        </div>
      )}
      {!premium && cancelled && (
        <div className="glass card current-plan">
          <b>Cancelled subscription: {planById(cancelled.plan).name}</b>
          <div className="muted small">{cancelledValid
            ? `Valid until ${new Date(cancelled.planExpiresAt).toLocaleString('en-IN')} — paste your original transaction ID to reactivate and use the remaining time.`
            : 'This subscription has expired and cannot be reactivated.'}</div>
          {cancelledValid && <span className="row">
            <input value={reactivateId} onChange={(e) => setReactivateId(e.target.value)} placeholder="Original transaction ID (UTR)" />
            <button className="btn primary" onClick={reactivate}>Reactivate</button>
          </span>}
        </div>
      )}
      <div className="glass card coupon-box">
        <b>🎟️ Coupon code</b>
        {applied
          ? <span className="muted"> {applied.code} — {applied.discount}% OFF applied ✓</span>
          : <span className="row">
              <input value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="Enter code" />
              <button className="btn small primary" onClick={applyCoupon}>Apply</button>
            </span>}
      </div>

      <div className="plans">
        {PLANS.filter((p) => p.id !== 'free').map((p) => (
          <div key={p.id} className={p.id === 'plus30' ? 'glass card plan featured' : 'glass card plan'}>
            <h3>{p.name} <Tick plan={p.id} /></h3>
            <div className="price">₹{priceFor(p)}
              {applied && <span className="muted small"> <s>₹{p.price}</s></span>}
              <span className="muted small"> / {p.label}</span></div>
            <ul>{p.perks.map((x) => <li key={x}>✓ {x}</li>)}</ul>
            <button className="btn gold full" disabled={premium && me.plan === p.id} onClick={() => buy(p)}>
              {premium && me.plan === p.id ? 'Current plan' : `Get ${p.name} — ₹${priceFor(p)}`}</button>
          </div>
        ))}
      </div>

      {paying && (
        <div className="modal-bg" onClick={() => setPaying(null)}>
        <div className="glass card pay-box pay-modal" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn pay-close" onClick={() => setPaying(null)}>✕</button>
          <h3>{paying.plan.name} — Pay ₹{paying.amount} via UPI</h3>
          <p className="muted small">QR scan karo — amount ₹{paying.amount} pehle se lock hai, galat amount bhar hi nahi sakta. Pay to <b>{UPI_ID}</b>.</p>
          <img className="upi-qr" alt="UPI QR code"
            src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(upiLink)}`} />
          <div className="pay-amount-note">Scan karke exactly <b>₹{paying.amount}</b> pay karo — amount QR me lock hai</div>
          <label>After paying, enter UTR / transaction ID
            <input value={utr} onChange={(e) => setUtr(e.target.value)} placeholder="e.g. 402312345678" /></label>
          <button className="btn gold full" onClick={submitUtr}>Paste transaction ID &amp; activate premium</button>
          <button className="btn ghost full" onClick={() => setPaying(null)}>Cancel</button>
        </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Admin ---------------- */
function Admin({ me, flash }) {
  const [users, setUsers] = useState([]);
  const [reports, setReports] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [payments, setPayments] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [couponDiscount, setCouponDiscount] = useState(50);
  const [couponUses, setCouponUses] = useState(10);
  const [tab, setTab] = useState('reports');

  useEffect(() => onSnapshot(query(collection(db, 'users'), limit(200)),
    (s) => setUsers(s.docs.map((d) => ({ uid: d.id, ...d.data() })))), []);
  useEffect(() => onSnapshot(query(collection(db, 'reports'), limit(200)),
    (s) => setReports(s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)))), []);
  useEffect(() => onSnapshot(query(collection(db, 'sessions'), limit(100)),
    (s) => setSessions(s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0)))), []);
  useEffect(() => onSnapshot(query(collection(db, 'payments'), limit(100)),
    (s) => setPayments(s.docs.map((d) => ({ id: d.id, ...d.data() })))), []);
  useEffect(() => onSnapshot(collection(db, 'coupons'),
    (s) => setCoupons(s.docs.map((d) => ({ id: d.id, ...d.data() })))), []);

  async function generateCoupon() {
    const code = 'STR' + Math.random().toString(36).slice(2, 8).toUpperCase();
    await setDoc(doc(db, 'coupons', code), {
      discount: Number(couponDiscount), maxUses: Number(couponUses) || 0,
      usedCount: 0, active: true, createdAt: serverTimestamp(),
    });
    flash(`Coupon created: ${code} (${couponDiscount}% OFF)`);
  }

  const grant = (u, plan) => updateDoc(doc(db, 'users', u.uid), {
    plan, planExpiresAt: plan === 'free' ? null : Date.now() + planById(plan).ms,
  }).then(() => flash(`${u.displayName} → ${plan}`));

  return (
    <div className="page wide">
      <div className="stats">
        <div className="glass card stat"><b>{users.length}</b><span>Users</span></div>
        <div className="glass card stat"><b>{reports.filter((r) => r.status === 'open').length}</b><span>Open reports</span></div>
        <div className="glass card stat"><b>{sessions.length}</b><span>Recent chats</span></div>
        <div className="glass card stat"><b>{users.filter((u) => isPremium(u)).length}</b><span>Premium users</span></div>
      </div>
      <div className="seg">
        {['reports', 'users', 'chats', 'payments', 'coupons'].map((t) => (
          <button key={t} className={tab === t ? 'seg-btn active' : 'seg-btn'} onClick={() => setTab(t)}>
            {t[0].toUpperCase() + t.slice(1)}</button>
        ))}
      </div>

      {tab === 'reports' && <div className="glass card">
        {reports.length === 0 && <p className="muted">No reports. 🎉</p>}
        {reports.map((r) => <div key={r.id} className="list-row wrap">
          <span><b>{r.reason}</b> — {r.reporterName} reported <b>{r.reportedName}</b>
            <span className="muted small"> · {fmtTime(r.createdAt)} · {r.status}{r.details ? ' · “' + r.details + '”' : ''}</span></span>
          {r.status === 'open' && <span className="row">
            <button className="btn small primary" onClick={() => updateDoc(doc(db, 'reports', r.id), { status: 'resolved' })}>Resolve</button>
            <button className="btn small danger" onClick={async () => {
              await updateDoc(doc(db, 'users', r.reported), { banned: true }).catch(() => {});
              await updateDoc(doc(db, 'reports', r.id), { status: 'banned' });
              flash('User banned.');
            }}>Ban user</button>
          </span>}
        </div>)}
      </div>}

      {tab === 'users' && <div className="glass card">
        {users.map((u) => <div key={u.uid} className="list-row wrap">
          <span className="row center-y"><Avatar src={u.photoURL} name={u.displayName} size={40} />
            <span><b>{u.displayName}</b> <span className="muted small">{handle(u)} · {u.email} · {u.gender} · DOB {u.dob} · {u.plan}{u.banned ? ' · BANNED' : ''}{u.role === 'admin' ? ' · ADMIN' : ''}</span></span></span>
          {u.uid !== me.uid && <span className="row">
            <button className="btn small ghost" onClick={() => grant(u, 'plus30')}>Give Plus</button>
            <button className="btn small ghost" onClick={() => grant(u, 'gold')}>Gold</button>
            <button className="btn small ghost" onClick={() => grant(u, 'free')}>Free</button>
            <button className={u.banned ? 'btn small primary' : 'btn small danger'}
              onClick={() => updateDoc(doc(db, 'users', u.uid), { banned: !u.banned })}>{u.banned ? 'Unban' : 'Ban'}</button>
          </span>}
        </div>)}
      </div>}

      {tab === 'chats' && <div className="glass card">
        <p className="muted small">Chat metadata only. Video is peer-to-peer and never recorded. Text/photo messages can be reviewed for a reported session in Firestore.</p>
        {sessions.map((s) => {
          const names = Object.values(s.participantInfo || {}).map((p) => handle(p)).join(' ↔ ');
          return <div key={s.id} className="list-row wrap"><span>{s.mode === 'video' ? '📹' : '💬'} <b>{names}</b></span>
            <span className="muted small">{fmtTime(s.createdAt)} · {s.status} · {s.id.slice(0, 8)}…</span></div>;
        })}
      </div>}

      {tab === 'payments' && <div className="glass card">
        {payments.length === 0 && <p className="muted">No payments yet.</p>}
        {payments.map((p) => <div key={p.id} className="list-row wrap">
          <span><b>₹{p.amount}</b> {planById(p.plan).name} ({planById(p.plan).label}) <span className="muted small">{p.email} · {p.status}{p.utr ? ' · UTR ' + p.utr : ''}{p.coupon ? ' · coupon ' + p.coupon : ''} · {fmtTime(p.createdAt)}</span></span>
          {p.status === 'pending' && <button className="btn small primary" onClick={async () => {
            await updateDoc(doc(db, 'users', p.uid), { plan: p.plan, planExpiresAt: Date.now() + planById(p.plan).ms });
            await updateDoc(doc(db, 'payments', p.id), { status: 'activated-manually' });
            flash('Premium activated.');
          }}>Activate premium</button>}
        </div>)}
      </div>}

      {tab === 'coupons' && <div className="glass card">
        <div className="row wrap">
          <label>Discount
            <select value={couponDiscount} onChange={(e) => setCouponDiscount(e.target.value)}>
              <option value={50}>50% OFF</option><option value={80}>80% OFF</option><option value={100}>100% OFF</option>
            </select></label>
          <label>Max uses<input type="number" min="1" value={couponUses} onChange={(e) => setCouponUses(e.target.value)} /></label>
          <button className="btn primary" onClick={generateCoupon}>Generate coupon</button>
        </div>
        {coupons.length === 0 && <p className="muted">No coupons yet.</p>}
        {coupons.map((c) => <div key={c.id} className="list-row wrap">
          <span><b>{c.id}</b> <span className="muted small">{c.discount}% OFF · used {c.usedCount || 0}/{c.maxUses || '∞'} · {c.active === false ? 'inactive' : 'active'}</span></span>
          <span className="row">
            <button className="btn small ghost" onClick={() => { navigator.clipboard?.writeText(c.id); flash('Copied ' + c.id); }}>Copy</button>
            <button className="btn small ghost" onClick={() => updateDoc(doc(db, 'coupons', c.id), { active: c.active === false })}>{c.active === false ? 'Activate' : 'Deactivate'}</button>
            <button className="btn small danger" onClick={() => deleteDoc(doc(db, 'coupons', c.id))}>Delete</button>
          </span>
        </div>)}
      </div>}
    </div>
  );
}
