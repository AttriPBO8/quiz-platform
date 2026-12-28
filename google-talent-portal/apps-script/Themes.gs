// Color themes. This is the only file to edit to add a theme.
// Each color is #rrggbb. Charts and status colors are fixed separately so a theme can never change what data means.
var THEMES = [
  { id: 'passport', name: 'Passport', dark: false, random: true,
    background: '#f4efe4', surface: '#fffcf5', raised: '#ffffff', text: '#1b2233', muted: '#545c6b', line: '#ddd4c2',
    accent: '#1f3a8a', accentText: '#ffffff', accentSoft: '#e4e9f7', stamp: '#a8321c', focus: '#c2410c' },
  { id: 'chalkboard', name: 'Chalkboard', dark: true, random: true,
    background: '#121c19', surface: '#1a2824', raised: '#22332e', text: '#edf3ef', muted: '#a8b8b0', line: '#2f433c',
    accent: '#f3c54a', accentText: '#1a1a1a', accentSoft: '#2c3a2a', stamp: '#ff9a76', focus: '#8fd3ff' },
  { id: 'monsoon', name: 'Monsoon', dark: false, random: true,
    background: '#eaf4f3', surface: '#f8fcfc', raised: '#ffffff', text: '#0f2a2e', muted: '#46605f', line: '#cfe1df',
    accent: '#00646d', accentText: '#ffffff', accentSoft: '#d5ecea', stamp: '#b4400b', focus: '#7c3aed' }
];
var THEME_FIELDS = ['background', 'surface', 'raised', 'text', 'muted', 'line', 'accent', 'accentText', 'accentSoft', 'stamp', 'focus'];

function validThemes_() {
  var seen = {}, out = [];
  (THEMES || []).forEach(function (t, n) {
    var bad = !t || typeof t !== 'object' || !/^[a-z0-9-]{1,32}$/.test(String(t.id)) || seen[t.id];
    if (!bad) THEME_FIELDS.forEach(function (f) { if (t[f] !== undefined && !/^#[0-9a-fA-F]{6}$/.test(String(t[f]))) bad = true; });
    if (bad) { console.warn('Theme ' + n + ' was skipped because it is not valid.'); return; }
    seen[t.id] = 1;
    var c = { id: t.id, name: String(t.name || t.id).slice(0, 40), dark: !!t.dark, random: t.random !== false };
    THEME_FIELDS.forEach(function (f) { if (t[f]) c[f] = t[f]; });
    out.push(c);
  });
  return out;
}
