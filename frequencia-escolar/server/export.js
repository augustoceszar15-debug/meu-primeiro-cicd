'use strict';
/**
 * Exportação genérica de documentos para PDF (pdfkit) e Excel (exceljs).
 * Documento: { title, subtitle, generatedBy, sections: [
 *   { type: 'kv', title, items: [[rótulo, valor], ...] },
 *   { type: 'table', title, columns: [{ key, label, width, align, format }], rows: [...] },
 *   { type: 'text', title, text } ] }
 */
const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');

const fmtCell = (col, row) => {
  const v = row[col.key];
  if (v === null || v === undefined || v === '') return col.format === 'pct' ? '—' : '';
  if (col.format === 'pct') return `${String(v).replace('.', ',')}%`;
  if (typeof v === 'number' && !Number.isInteger(v)) return String(v).replace('.', ',');
  return String(v);
};

function stamp() {
  return new Date().toLocaleString('pt-BR', { timeZone: process.env.TZ_ESCOLA || 'America/Sao_Paulo' });
}

function toPDF(doc) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: doc.title, Creator: 'Frequência Escolar' } });
    const chunks = [];
    pdf.on('data', (c) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);

    const W = pdf.page.width - 80;
    const bottom = () => pdf.page.height - 50;
    const ensure = (h) => { if (pdf.y + h > bottom()) pdf.addPage(); };

    pdf.fillColor('#1f3a5f').font('Helvetica-Bold').fontSize(16).text(doc.title, { width: W });
    if (doc.subtitle) pdf.moveDown(0.2).fillColor('#555').font('Helvetica').fontSize(10).text(doc.subtitle, { width: W });
    pdf.moveDown(0.2).fillColor('#888').fontSize(8).text(`Gerado em ${stamp()}${doc.generatedBy ? ` por ${doc.generatedBy}` : ''}`);
    pdf.moveDown(0.8);

    for (const sec of doc.sections || []) {
      ensure(40);
      if (sec.title) {
        pdf.fillColor('#1f3a5f').font('Helvetica-Bold').fontSize(12).text(sec.title, 40, pdf.y, { width: W });
        pdf.moveDown(0.3);
      }
      if (sec.type === 'text') {
        pdf.fillColor('#222').font('Helvetica').fontSize(9.5).text(sec.text || '', 40, pdf.y, { width: W });
        pdf.moveDown(0.8);
      } else if (sec.type === 'kv') {
        for (const [k, v] of sec.items) {
          ensure(16);
          const y = pdf.y;
          pdf.fillColor('#555').font('Helvetica').fontSize(9.5).text(k, 40, y, { width: W * 0.45 });
          pdf.fillColor('#111').font('Helvetica-Bold').text(String(v ?? '—'), 40 + W * 0.47, y, { width: W * 0.53 });
          pdf.y = Math.max(pdf.y, y + 14);
        }
        pdf.moveDown(0.8);
      } else if (sec.type === 'table') {
        const cols = sec.columns;
        const total = cols.reduce((s, c) => s + (c.width || 1), 0);
        const widths = cols.map((c) => ((c.width || 1) / total) * W);
        const drawHeader = () => {
          const y = pdf.y;
          pdf.rect(40, y, W, 18).fill('#e8eef6');
          let x = 40;
          pdf.fillColor('#1f3a5f').font('Helvetica-Bold').fontSize(8.5);
          cols.forEach((c, i) => { pdf.text(c.label, x + 3, y + 5, { width: widths[i] - 6, align: c.align || 'left', lineBreak: false, ellipsis: true }); x += widths[i]; });
          pdf.y = y + 18;
        };
        if (!sec.rows.length) {
          pdf.fillColor('#777').font('Helvetica-Oblique').fontSize(9).text('Nenhum registro encontrado.', 40, pdf.y);
          pdf.moveDown(0.8);
          continue;
        }
        ensure(36);
        drawHeader();
        pdf.font('Helvetica').fontSize(8.5);
        sec.rows.forEach((row, ri) => {
          const texts = cols.map((c) => fmtCell(c, row));
          const h = Math.max(15, ...texts.map((t, i) => pdf.heightOfString(t, { width: widths[i] - 6 }) + 6));
          if (pdf.y + h > bottom()) { pdf.addPage(); drawHeader(); pdf.font('Helvetica').fontSize(8.5); }
          const y = pdf.y;
          if (ri % 2) pdf.rect(40, y, W, h).fill('#f7f9fc');
          let x = 40;
          pdf.fillColor('#222');
          texts.forEach((t, i) => { pdf.text(t, x + 3, y + 3, { width: widths[i] - 6, align: cols[i].align || 'left' }); x += widths[i]; });
          pdf.y = y + h;
        });
        pdf.moveDown(0.8);
      }
    }

    const range = pdf.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      pdf.switchToPage(i);
      pdf.fillColor('#999').font('Helvetica').fontSize(7.5)
        .text(`${doc.title} — página ${i + 1} de ${range.count}`, 40, pdf.page.height - 30, { width: W, align: 'center', lineBreak: false });
    }
    pdf.end();
  });
}

async function toXLSX(doc) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Frequência Escolar';
  wb.created = new Date();
  const used = new Set();
  const sheetName = (t) => {
    let base = String(t || 'Planilha').replace(/[\\/?*[\]:]/g, ' ').slice(0, 28).trim() || 'Planilha';
    let n = base; let i = 2;
    while (used.has(n.toLowerCase())) n = `${base.slice(0, 25)} ${i++}`;
    used.add(n.toLowerCase());
    return n;
  };

  const resumo = wb.addWorksheet(sheetName('Resumo'));
  resumo.addRow([doc.title]).font = { bold: true, size: 14 };
  if (doc.subtitle) resumo.addRow([doc.subtitle]);
  resumo.addRow([`Gerado em ${stamp()}${doc.generatedBy ? ` por ${doc.generatedBy}` : ''}`]).font = { italic: true, color: { argb: 'FF888888' } };
  resumo.addRow([]);
  resumo.getColumn(1).width = 42; resumo.getColumn(2).width = 40;

  for (const sec of doc.sections || []) {
    if (sec.type === 'kv') {
      if (sec.title) resumo.addRow([sec.title]).font = { bold: true };
      for (const [k, v] of sec.items) resumo.addRow([k, v ?? '—']);
      resumo.addRow([]);
    } else if (sec.type === 'text') {
      if (sec.title) resumo.addRow([sec.title]).font = { bold: true };
      for (const line of String(sec.text || '').split('\n')) resumo.addRow([line]);
      resumo.addRow([]);
    } else if (sec.type === 'table') {
      const ws = wb.addWorksheet(sheetName(sec.title));
      ws.columns = sec.columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(10, Math.min(45, (c.width || 1) * 9)) }));
      for (const row of sec.rows) {
        const r = {};
        for (const c of sec.columns) {
          const v = row[c.key];
          r[c.key] = c.format === 'pct' ? (v == null ? null : v / 100) : v;
        }
        ws.addRow(r);
      }
      sec.columns.forEach((c, i) => {
        if (c.format === 'pct') ws.getColumn(i + 1).numFmt = '0.0%';
        if (c.align === 'right') ws.getColumn(i + 1).alignment = { horizontal: 'right' };
      });
      const h = ws.getRow(1);
      h.font = { bold: true, color: { argb: 'FF1F3A5F' } };
      h.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
      if (sec.rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sec.columns.length } };
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function safeFilename(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9-_]+/g, '_').replace(/_+/g, '_').slice(0, 80);
}

module.exports = { toPDF, toXLSX, safeFilename };
