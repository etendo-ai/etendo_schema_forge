/**
 * Flag `support-roadmap-tool`: a suggestion ticket is filed only for what the user asked for. A capability question
 * ("¿Se puede conectar Etendo con TikTok Shop?") is not a request: the agent answered it and, on its own initiative,
 * opened a suggestion (EGS-711). The prompt now says so; this module enforces it where the prompt alone may not hold.
 *
 * Deliberately simple and conservative (Spanish and English): the suggestion goes through only when
 *  - the user's current message, or the one right before it, explicitly asks to pass something to the team or states a
 *    suggestion / request of their own (see EXPLICIT), or
 *  - the current message is a plain acceptance ("sí", "dale", "ok", "please do") and the assistant's last message
 *    before it was an offer to pass the idea to the team.
 * Anything doubtful is "not requested": the tool then tells the model to offer instead, and the user's next message
 * can still accept. Only text parts of the UI messages are read.
 */

const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

const EXPLICIT = [
  // ES: "pasa(le) esto al equipo", "pasalo a soporte", "trasladalo", "enviale la idea al equipo de producto"
  /\b(pasa|pasale|pasalo|pasala|pasalos|pasadle|pasar|pasarle|pasarlo|pasarla|traslada|trasladalo|trasladale|envia|enviale|enviarle|enviarlo|mandale|mandalo|comunica|comunicale|dile|decile|avisa|avisale)\b.{0,60}\b(equipo|soporte|producto|desarrollo|desarrolladores)\b/,
  /\b(registra|registralo|anota|anotalo|apunta|apuntalo|abre|abreme|crea|creame|deja|dejame|levanta)\b.{0,40}\b(sugerencia|solicitud|peticion|ticket|idea|propuesta|caso)\b/,
  /\b(esta|mi|una|la|otra|nueva) sugerencia\b/, /\bsugerencia:/, /\b(quiero|queria|quisiera|voy a|vamos a|me gustaria|nos gustaria) (hacer|dejar|enviar|mandar|proponer|plantear)( una| un)? (sugerencia|propuesta|idea|peticion|solicitud)\b/,
  /\bsugiero\b/, /\bsugerimos\b/, /\bpropongo\b/, /\bproponemos\b/, /\bpropuesta de mejora\b/,
  /\b(me|nos) gustaria (que|poder|tener)\b/, /\bseria (bueno|buenisimo|genial|ideal|util|interesante|estupendo|ideal) (que|poder|tener|si)\b/,
  /\b(podrian|podriais|pueden|podeis|podrias) (agregar|anadir|incluir|implementar|desarrollar|habilitar|integrar|poner|crear|hacer que)\b/,
  /\b(deberian|deberiais) (agregar|anadir|incluir|implementar|tener|permitir|integrar)\b/, /\bechamos en falta\b/, /\bechando en falta\b/, /\bechamos de menos\b/,
  /\bnecesitamos que\b.{0,80}\b(agreguen|anadan|incluyan|implementen|desarrollen|integren|permitan|tengan)\b/,
  // EN
  /\b(pass|forward|send|raise|submit|relay|log|file|register|report)\b.{0,40}\b(to|with|for) (the |your )?(team|support|product|developers)\b/,
  /\b(please )?(open|create|file|log|submit|make) (a |an )?(suggestion|feature request|request|ticket|idea)\b/,
  /\b(my|a|this|the) (suggestion|feature request)\b/, /\bi (would like to |want to |wanna )?(suggest|propose)\b/, /\bi suggest\b/,
  /\bit would be (nice|great|good|helpful|awesome|ideal) (if|to|that)\b/, /\b(could|can|would) you (please )?(add|implement|include|support|integrate|develop|build)\b/,
  /\bplease (add|implement|include|support|integrate|develop|build)\b/, /\bwe('d| would) (like|love) (you to|to see|it if)\b/, /\bi('d| would) (like|love) (you to|to see|it if)\b/,
];

/** A bare "yes": nothing else in the message. Punctuation and a polite tail are allowed. */
const ACCEPT = /^(si|sii+|sip|claro|claro que si|dale|ok|okey|okay|vale|perfecto|de acuerdo|por favor|adelante|hazlo|haz lo|buena idea|bueno|genial|yes|yep|yeah|sure|please|please do|go ahead|do it|sounds good)( (por favor|gracias|dale|hazlo|adelante|pasalo|pasala|please|thanks|thank you))*$/;

/** What the assistant offered: pass it to the team / file it as a suggestion, as a question or an "if you like". */
const OFFER = [
  /\b(equipo|sugerencia|propuesta|idea|soporte)\b.{0,120}(\?|\bsi (quieres|quiere|lo deseas|lo desea|prefieres|prefiere|gustas)\b)/,
  /\b(si (quieres|quiere|lo deseas|lo desea|prefieres|prefiere|gustas)|quieres que|quiere que|te gustaria que|le gustaria que|puedo pasar|puedo pasarlo|puedo pasarla|puedo enviar|puedo registrar|paso la idea|lo paso al equipo)\b.{0,120}\b(equipo|sugerencia|propuesta|idea|soporte)\b/,
  /\b(if you('d)? like|would you like me to|do you want me to|want me to|i can (pass|forward|send|log|file|register))\b.{0,120}\b(team|suggestion|idea|request|support)\b/,
];

const textOf = message => (message?.parts || []).filter(p => p?.type === 'text').map(p => p.text).join(' ');

const isExplicit = text => {
  const t = fold(text);
  return t !== '' && EXPLICIT.some(pattern => pattern.test(t));
};

const isAcceptance = text => ACCEPT.test(fold(text).replace(/[.,;:!¡¿?"'()]+/g, ' ').replace(/\s+/g, ' ').trim());

const isOffer = text => {
  const t = fold(text);
  return t !== '' && OFFER.some(pattern => pattern.test(t));
};

/**
 * Whether the conversation shows that the user asked for a suggestion to be passed on: `uiMessages` is the chat as the
 * front sent it (the last message is the user's current one). Anything but an array reads as "no".
 */
export function userAskedForSuggestion(uiMessages) {
  if (!Array.isArray(uiMessages)) return false;
  const turns = uiMessages.filter(m => m?.role === 'user' || m?.role === 'assistant');
  const lastUser = turns.map(m => m.role).lastIndexOf('user');
  if (lastUser < 0) return false;
  const current = textOf(turns[lastUser]);
  if (isExplicit(current)) return true;
  const before = turns.slice(0, lastUser);
  const previousUser = before.findLast(m => m.role === 'user');
  if (previousUser && isExplicit(textOf(previousUser))) return true;
  const previousAssistant = before.at(-1)?.role === 'assistant' ? before.at(-1) : undefined;
  return Boolean(previousAssistant) && isAcceptance(current) && isOffer(textOf(previousAssistant));
}
