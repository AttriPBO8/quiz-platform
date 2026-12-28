// Writes the sample Excel files in ../samples from the same sample quizzes the app seeds.
'use strict';
const fs = require('fs');
const path = require('path');
const { zipSync, strToU8 } = require('fflate');
const { load } = require('../test/load.js');

const outDir = path.join(__dirname, '..', '..', 'samples');
const x = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const col = (n) => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const decl = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
function xlsx(rows, name) {
  const data = rows.map((r, i) => '<row r="' + (i + 1) + '">' + r.map((v, j) => '<c r="' + col(j) + (i + 1) + '" t="inlineStr"' + (i === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + x(v) + '</t></is></c>').join('') + '</row>').join('');
  const widths = rows[0].map((h, j) => { const w = Math.min(60, Math.max(12, ...rows.map((r) => String(r[j] || '').length + 2))); return '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('');
  return zipSync({
    '[Content_Types].xml': strToU8(decl + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8(decl + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(decl + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="' + x(name) + '" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8(decl + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8(decl + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(decl + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + widths + '</cols><sheetData>' + data + '</sheetData></worksheet>')
  });
}
const T = load();
const quizzes = vmArray(T.ctx.SAMPLE_QUIZZES_).concat([T.ctx.SAMPLE_QUIZ_B_]);
function vmArray(a) { return JSON.parse(JSON.stringify(a)); }
const head = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Correct Option'];
fs.mkdirSync(outDir, { recursive: true });
for (const q of JSON.parse(JSON.stringify(quizzes))) {
  const rows = [head].concat(q.q.map((r, n) => { const shift = (n * 3 + 1) % 4, o = [r[1], r[2], r[3], r[4]], rot = o.slice(4 - shift).concat(o.slice(0, 4 - shift)); return [r[0]].concat(rot, ['ABCD'[shift]]); }));
  fs.writeFileSync(path.join(outDir, 'quiz - ' + q.title + '.xlsx'), xlsx(rows, 'Quiz'));
}
fs.writeFileSync(path.join(outDir, 'quiz-template.xlsx'), xlsx([head, ['Type your question here', 'First option', 'Second option', 'Third option', 'Fourth option', 'B']], 'Quiz'));
const ph = ['First Name', 'Last Name', 'Phone', 'Email', 'Access (User or Trainer)', 'Education (School, Graduate or Post Graduate)', 'Work Skills', 'Trainings Completed', 'State', 'District', 'Board', 'Role', 'Batch'];
const people = [
  ['Ritu', 'Mishra', '90000 02201', 'ritu.mishra@upload.example', 'Trainer', 'Post Graduate', 'Coaching, Communication', '', 'Uttar Pradesh', 'Varanasi', 'CBSE', 'Trainer', 'Varanasi Test Batch'],
  ['Aman', 'Gupta', '90000 02202', 'aman.gupta@upload.example', 'User', 'Graduate', 'MS Excel, Sales', '', 'Uttar Pradesh', 'Varanasi', 'State Board', 'Sales executive', 'Varanasi Test Batch'],
  ['Pooja', 'Rawat', '90000 02203', 'pooja.rawat@upload.example', 'User', 'School', 'Tailoring', 'Basic Computer Course', 'Uttarakhand', 'Dehradun', 'State Board', 'Machine operator', 'Varanasi Test Batch'],
  ['Farhan', 'Siddiqui', '90000 02204', '', 'User', 'Graduate', 'Driving, Warehouse', '', 'Uttar Pradesh', 'Prayagraj', 'State Board', 'Store keeper', 'Varanasi Test Batch'],
  ['Neelam', 'Chauhan', '90000 02205', 'neelam.chauhan@upload.example', 'User', 'Post Graduate', 'Accounts, Tally, MS Excel', 'First Aid Basics', 'Uttar Pradesh', 'Varanasi', 'CBSE', 'Accounts assistant', 'Varanasi Test Batch'],
  ['Vivek', 'Tripathi', '90000 02206', 'vivek.tripathi@upload.example', 'User', 'Graduate', 'Customer service, Hindi typing', '', 'Bihar', 'Patna', 'State Board', 'Customer service associate', 'Varanasi Test Batch']];
fs.writeFileSync(path.join(outDir, 'people - sample upload.xlsx'), xlsx([ph].concat(people), 'People'));
fs.writeFileSync(path.join(outDir, 'people-template.xlsx'), xlsx([ph, ['Priya', 'Singh', '98765 43210', 'priya@example.org', 'User', 'Graduate', 'MS Excel, Data entry', 'First Aid Basics', 'Madhya Pradesh', 'Bhopal', 'CBSE', 'Data entry operator', 'Bhopal Batch 1']], 'People'));
console.log('Wrote', fs.readdirSync(outDir).join(', '));
