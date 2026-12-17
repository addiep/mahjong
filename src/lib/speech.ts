/**
 * Todo E -- Text-to-Speech Event Announcements.
 *
 * Thin wrapper over the browser Web Speech API (window.speechSynthesis).
 * No external dependency; the API is widely supported in modern browsers,
 * so no fallback is provided for the family-game target.
 *
 * Queued, not cancelled (bug fix, 2026-07-09): speak() used to call
 * speechSynthesis.cancel() before every utterance. That silently swallowed
 * the FIRST of two events fired close together -- e.g. an AI claims a
 * discarded tile, then immediately discards again as its own turn -- because
 * the second speak() cancelled the first utterance before it could be heard.
 * The server drives AI turns back-to-back with no artificial delay
 * (game-session.ts), so the claim announcement was almost always the one
 * cancelled. speechSynthesis.speak() already queues an
 * utterance after whatever is currently speaking when called without a
 * preceding cancel(), so simply dropping the cancel() lets a short burst of
 * real events play out in full, in the order they happened.
 *
 * British voice preference (2026-07-09): left unset, speechSynthesis.speak()
 * falls back to whatever the browser/OS considers its default voice, which is
 * usually American English (e.g. Samantha/Alex on macOS Safari) regardless of
 * system locale. getPreferredVoice() searches the voices the browser actually
 * has installed and prefers a short list of known-good British ones (macOS's
 * own Daniel/Kate/Serena, then Chrome's "Google UK English" pair), falling
 * back to any other voice tagged en-GB, and finally to the browser default if
 * none is available. voiceschanged is listened for once at module load,
 * since most browsers populate the voice list asynchronously and
 * getVoices() can return an empty array on the very first call.
 */

let cachedVoices: SpeechSynthesisVoice[] = [];

function refreshVoices(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) cachedVoices = voices;
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoices();
  window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
}

// Ordered by preference: named voices known to sound good, checked before
// falling back to "any voice tagged en-GB". macOS/Safari ship Daniel/Kate/
// Serena; Chrome offers its own "Google UK English" pair instead.
const PREFERRED_UK_VOICE_NAMES = [
  'Daniel',
  'Google UK English Male',
  'Kate',
  'Serena',
  'Google UK English Female',
];

function pickBritishVoice(): SpeechSynthesisVoice | undefined {
  if (cachedVoices.length === 0) refreshVoices();
  for (const name of PREFERRED_UK_VOICE_NAMES) {
    const match = cachedVoices.find(v => v.name === name);
    if (match) return match;
  }
  return cachedVoices.find(v => v.lang === 'en-GB')
    ?? cachedVoices.find(v => v.lang?.startsWith('en-GB'));
}

// Voices handed out to players, best first. Which of these exist depends on the
// computer and browser; novelty voices are deliberately left out.
const PLAYER_VOICE_NAMES = [
  'Daniel', 'Karen', 'Moira', 'Rishi', 'Tessa', 'Kate', 'Serena',
  'Google UK English Female', 'Google UK English Male', 'Samantha',
];

let speakers: string[] = [];

/**
 * Tell the voiceover who is playing, so each player's events get their own
 * voice. Sorted, so a player keeps the same voice when the seats rotate.
 */
export function setSpeakers(names: readonly string[]): void {
  speakers = [...names].sort();
}

/** The voice (and pitch) for an event line, chosen by whose name it starts with. */
function playerVoice(text: string): { voice: SpeechSynthesisVoice | undefined; pitch: number } {
  const who = speakers.findIndex(name => text.startsWith(`${name} `));
  if (who < 0) return { voice: pickBritishVoice(), pitch: 1 };
  if (cachedVoices.length === 0) refreshVoices();
  const found = PLAYER_VOICE_NAMES
    .map(n => cachedVoices.find(v => v.lang?.startsWith('en') && (v.name === n || v.name.startsWith(`${n} (`))))
    .filter((v): v is SpeechSynthesisVoice => v !== undefined);
  // Other systems (Windows, say) name their voices differently: make up the
  // numbers from whatever other English voices are installed, British first.
  if (found.length < speakers.length) {
    const others = cachedVoices
      .filter(v => v.lang?.startsWith('en') && !found.includes(v))
      .sort((a, b) => Number(b.lang === 'en-GB') - Number(a.lang === 'en-GB'));
    found.push(...others.slice(0, speakers.length - found.length));
  }
  if (found.length === 0) return { voice: pickBritishVoice(), pitch: 1 };
  // With fewer voices than players, a second round is told apart by pitch.
  return { voice: found[who % found.length], pitch: who < found.length ? 1 : 1.3 };
}

/**
 * What to say aloud for an event line. Discards and claims are by far the most
 * frequent, so they are cut to the essentials: 'AI 4 discarded the 4 of
 * characters' becomes '4 characters', and 'AI 4 punged the 7 of bamboo'
 * becomes 'pung'. A single is spoken in the singular: '1 circle'. The player's voice says who it was. The written log keeps
 * the full line, and every other event is spoken as written.
 */
export function spokenText(text: string): string {
  const discard = /^.+ discarded the (.+)$/.exec(text);
  if (discard) {
    // Aloud: '1 circle', '1 character', '1 bamboo', but '4 bamboos' like the others.
    const [, value, suit] = /^(\S+) of (\w+)$/.exec(discard[1]!) ?? [];
    if (!value || !suit) return discard[1]!.replace(' of ', ' ');
    const plural = suit === 'bamboo' ? 'bamboos' : suit;
    return value === '1' ? `1 ${suit.replace(/s$/, '')}` : `${value} ${plural}`;
  }
  const claim = /^.+ (pung|kong|chow)ed the .+$/.exec(text);
  if (claim) return claim[1]!;
  if (/^.+ added a kong of .+$/.test(text)) return 'kong';
  return text;
}

export function speak(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(spokenText(text));
  const { voice, pitch } = playerVoice(text);
  utterance.pitch = pitch;
  if (voice) {
    utterance.voice = voice;
    utterance.lang = voice.lang;
  } else {
    // Best-effort hint even when no matching voice is installed -- some
    // browsers pick a closer-matching default voice based on lang alone.
    utterance.lang = 'en-GB';
  }
  window.speechSynthesis.speak(utterance);
}
