import { format } from 'date-fns';
import { saveFile } from './saveFile';
import { COLUMNS, sortValue } from './routeColumns';
import { fmtDateTime, fmtNumber, splitDuration } from './format';

// Export the routes table to Excel or PDF. Both get every column, including the
// ones hidden on narrow screens, and the routes in the order they are given.
// The libraries are only loaded when exporting.

const fileName = (ext) => `bike-routes-${format(new Date(), 'yyyy-MM-dd')}.${ext}`;

const title = (col) => col.sortLabel ?? col.label;

const DAY_S = 86400;

// Real numbers and dates (not text), so they can be sorted and summed in Excel
function excelCell(col, route) {
    if (col.key === 'routeName') return { value: route.routeName || '', type: String };
    const value = sortValue(route, col.key);
    if (value === null || Number.isNaN(value)) return null;
    if (col.key === 'startTime') {
        // Excel dates have no time zone and the library writes them in UTC: shift to show local time
        const offsetMs = new Date(value).getTimezoneOffset() * 60_000;
        return { value: new Date(value - offsetMs), type: Date, format: 'dd/mm/yyyy hh:mm' };
    }
    // Excel stores durations as fractions of a day
    if (col.unit === 'h:mm') return { value: value / DAY_S, type: Number, format: '[h]:mm' };
    return { value, type: Number, format: col.decimals ? `#,##0.${'0'.repeat(col.decimals)}` : '#,##0' };
}

export async function exportTableExcel(routes) {
    const { default: writeExcelFile } = await import('write-excel-file/browser');
    const header = COLUMNS.map(col => ({
        value: col.unit ? `${title(col)} (${col.unit})` : title(col),
        fontWeight: 'bold',
        align: col.align === 'start' ? 'left' : 'right',
    }));
    const rows = routes.map(r => COLUMNS.map(col => excelCell(col, r)));
    const columns = COLUMNS.map((col, i) => ({
        width: col.key === 'routeName' ? 32 : Math.max(17, header[i].value.length + 2),
    }));
    const blob = await writeExcelFile([header, ...rows], { columns, sheet: 'Routes', stickyRowsCount: 1 }).toBlob();
    await saveFile(blob, fileName('xlsx'));
}

// The PDF's built-in font only has Western European characters. Some locales
// group thousands with special spaces, and names may have emoji or other scripts.
const pdfText = (text) => String(text)
    .normalize('NFC')
    .replace(/[\u00a0\u2009\u202f]/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7e\u00a1-\u00ff]+/gu, '?');

/** @param {string} [query] - search the routes were filtered with, shown under the title */
export async function exportTablePdf(routes, query = '') {
    const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const margin = 12;

    const sum = (key) => routes.reduce((total, r) => total + (r.summary[key] || 0), 0);
    const time = splitDuration(sum('totalMovingTime'));
    const details = [
        `${fmtNumber(routes.length)} ${routes.length === 1 ? 'route' : 'routes'}`,
        `${fmtNumber(sum('totalDistance'), 1)} km`,
        `${fmtNumber(time.hours)} h ${time.minutes} min moving`,
        ...(query ? [`Search: "${query}"`] : []),
        `Exported ${fmtDateTime(new Date())}`,
    ].join('  |  ');

    doc.setFontSize(16);
    doc.text('My Bike Routes', margin, 16);
    doc.setFontSize(9);
    doc.setTextColor(110);
    doc.text(pdfText(details), margin, 22);

    autoTable(doc, {
        startY: 27,
        margin: { left: margin, right: margin, top: margin, bottom: 14 },
        head: [COLUMNS.map(col => (col.unit ? `${title(col)}\n(${col.unit})` : title(col)))],
        body: routes.map(r => COLUMNS.map(col => pdfText(col.render ? col.render(r) : r.routeName || ''))),
        styles: { fontSize: 8, cellPadding: 1.8, overflow: 'linebreak' },
        headStyles: { fillColor: [13, 148, 136], textColor: 255, valign: 'middle' },
        alternateRowStyles: { fillColor: [245, 247, 247] },
        rowPageBreak: 'avoid',
        columnStyles: { 0: { cellWidth: 55 }, 1: { cellWidth: 30 } },
        didParseCell: ({ cell, column }) => {
            if (COLUMNS[column.index].align !== 'start') cell.styles.halign = 'right';
        },
    });

    const pages = doc.getNumberOfPages();
    const { width, height } = doc.internal.pageSize;
    doc.setFontSize(8);
    doc.setTextColor(110);
    for (let i = 1; i <= pages; i++) {
        doc.setPage(i);
        doc.text(`${i} / ${pages}`, width - margin, height - 7, { align: 'right' });
    }
    await saveFile(doc.output('blob'), fileName('pdf'));
}
