import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';

export type MasterImportKind = 'warehouses' | 'pic_access' | 'pallets' | 'items' | 'units';

interface TemplateSpec {
  fileName: string;
  sheetName: string;
  headers: string[];
  sampleRows: string[][];
  columns: { width: number }[];
}

export const MASTER_TEMPLATE_SPECS: Record<MasterImportKind, TemplateSpec> = {
  warehouses: {
    fileName: 'Template-Master-Gudang.xlsx',
    sheetName: 'Gudang',
    headers: ['Nama Gudang', 'Lokasi', 'PIC Staff', 'Nama Zona', 'Tipe Zona', 'Suhu'],
    sampleRows: [
      ['Gudang Utama', 'Jakarta', 'Budi, Rina', 'Racking A', 'racking', ''],
      ['Gudang Utama', 'Jakarta', 'Budi, Rina', 'Freezer 1', 'freezer', '-20C'],
    ],
    columns: [{ width: 24 }, { width: 18 }, { width: 22 }, { width: 20 }, { width: 16 }, { width: 12 }],
  },
  pic_access: {
    fileName: 'Template-Akses-PIC.xlsx',
    sheetName: 'Akses PIC',
    headers: ['Nama PIC', 'Peran', 'Gudang'],
    sampleRows: [
      ['Budi', 'staff', 'Gudang Utama'],
      ['Andi', 'leader', 'Gudang Utama'],
    ],
    columns: [{ width: 24 }, { width: 14 }, { width: 28 }],
  },
  pallets: {
    fileName: 'Template-Master-Pallet.xlsx',
    sheetName: 'No Pallet',
    headers: ['Gudang', 'No. Pallet', 'Zona Racking'],
    sampleRows: [
      ['Gudang Utama', 'PLT-A01', 'Racking A'],
      ['Gudang Utama', 'PLT-A02', 'Racking A'],
    ],
    columns: [{ width: 24 }, { width: 18 }, { width: 22 }],
  },
  items: {
    fileName: 'Template-Master-Barang.xlsx',
    sheetName: 'Barang',
    headers: ['Nama Barang', 'Satuan Default'],
    sampleRows: [
      ['Daging Sapi Beku 1 Kg', 'Karton'],
      ['Fillet Ayam 2 Kg', 'Box'],
    ],
    columns: [{ width: 34 }, { width: 18 }],
  },
  units: {
    fileName: 'Template-Master-Satuan.xlsx',
    sheetName: 'Satuan',
    headers: ['Nama Satuan'],
    sampleRows: [['Karton'], ['Box'], ['Kg']],
    columns: [{ width: 22 }],
  },
};

export async function downloadMasterTemplate(kind: MasterImportKind): Promise<void> {
  const spec = MASTER_TEMPLATE_SPECS[kind];
  const headerRow: Row = spec.headers.map((h) => ({
    value: h,
    fontWeight: 'bold' as const,
    backgroundColor: '#F1F5F9',
    textColor: '#0F172A',
    type: String,
  }));
  const bodyRows: Row[] = spec.sampleRows.map((row) =>
    row.map((val) => ({
      value: val,
      type: String,
    }))
  );

  await writeXlsxFile([
    {
      sheet: spec.sheetName,
      data: [headerRow, ...bodyRows],
      columns: spec.columns,
    },
  ]).toFile(spec.fileName);
}

function normalizeHeader(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseCsvMatrix(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '').trim();
  if (!clean) return [];
  const firstLine = clean.split(/\r?\n/)[0] || '';
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];
    if (ch === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && next === '\n') i += 1;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val).trim();
}

function findColumnIndex(headers: string[], aliases: string[], fallbackIndex: number): number {
  for (let i = 0; i < headers.length; i += 1) {
    if (aliases.includes(headers[i])) return i;
  }
  return fallbackIndex < headers.length ? fallbackIndex : -1;
}

export interface ParsedTemplateResult {
  headers: string[];
  rawRows: string[][];
  payloadRows: Record<string, unknown>[];
}

export async function parseMasterTemplateFile(
  file: File,
  kind: MasterImportKind
): Promise<ParsedTemplateResult> {
  const ext = file.name.toLowerCase();
  let matrix: string[][] = [];

  if (ext.endsWith('.csv') || ext.endsWith('.txt')) {
    const text = await file.text();
    matrix = parseCsvMatrix(text);
  } else {
    const sheetRows = await readSheet(file);
    matrix = sheetRows
      .map((r) => r.map((c) => cellToString(c)))
      .filter((r) => r.some((c) => c.length > 0));
  }

  if (matrix.length < 2) {
    throw new Error('File tidak berisi baris data.');
  }

  const rawHeaders = matrix[0];
  const normHeaders = rawHeaders.map(normalizeHeader);
  const dataRows = matrix.slice(1).filter((r) => r.some((c) => c.length > 0));

  const payloadRows: Record<string, unknown>[] = [];

  if (kind === 'warehouses') {
    const idxName = findColumnIndex(normHeaders, ['nama gudang', 'gudang', 'name', 'warehouse'], 0);
    const idxLoc = findColumnIndex(normHeaders, ['lokasi', 'location', 'area'], 1);
    const idxPics = findColumnIndex(normHeaders, ['pic staff', 'pic gudang', 'pic', 'pics'], 2);
    const idxZoneName = findColumnIndex(normHeaders, ['nama zona', 'zona', 'zone', 'zonename'], 3);
    const idxZoneType = findColumnIndex(normHeaders, ['tipe zona', 'jenis zona', 'zonetype', 'type'], 4);
    const idxTemp = findColumnIndex(normHeaders, ['suhu', 'temperature', 'temp'], 5);

    for (const r of dataRows) {
      payloadRows.push({
        name: idxName >= 0 ? r[idxName] || '' : '',
        location: idxLoc >= 0 ? r[idxLoc] || '' : '',
        pics: idxPics >= 0 ? r[idxPics] || '' : '',
        zoneName: idxZoneName >= 0 ? r[idxZoneName] || '' : '',
        zoneType: idxZoneType >= 0 ? r[idxZoneType] || '' : '',
        temperature: idxTemp >= 0 ? r[idxTemp] || '' : '',
      });
    }
  } else if (kind === 'pic_access') {
    const idxName = findColumnIndex(normHeaders, ['nama pic', 'nama', 'pic', 'name'], 0);
    const idxRole = findColumnIndex(normHeaders, ['peran', 'role', 'akses'], 1);
    const idxWh = findColumnIndex(normHeaders, ['gudang', 'warehouses', 'warehouse'], 2);

    for (const r of dataRows) {
      payloadRows.push({
        name: idxName >= 0 ? r[idxName] || '' : '',
        role: idxRole >= 0 ? r[idxRole] || 'staff' : 'staff',
        warehouses: idxWh >= 0 ? r[idxWh] || '' : '',
      });
    }
  } else if (kind === 'pallets') {
    const idxWh = findColumnIndex(normHeaders, ['gudang', 'nama gudang', 'warehouse', 'warehousename'], 0);
    const idxPallet = findColumnIndex(normHeaders, ['no pallet', 'pallet', 'palletno', 'nomor pallet'], 1);
    const idxZone = findColumnIndex(normHeaders, ['zona racking', 'zona', 'racking', 'zonename', 'zone'], 2);

    for (const r of dataRows) {
      payloadRows.push({
        warehouseName: idxWh >= 0 ? r[idxWh] || '' : '',
        palletNo: idxPallet >= 0 ? r[idxPallet] || '' : '',
        zoneName: idxZone >= 0 ? r[idxZone] || '' : '',
      });
    }
  } else if (kind === 'items') {
    const idxName = findColumnIndex(normHeaders, ['nama barang', 'nama item', 'barang', 'item', 'name'], 0);
    const idxUnit = findColumnIndex(normHeaders, ['satuan default', 'satuan', 'defaultunit', 'unit'], 1);

    for (const r of dataRows) {
      payloadRows.push({
        name: idxName >= 0 ? r[idxName] || '' : '',
        defaultUnit: idxUnit >= 0 ? r[idxUnit] || '' : '',
      });
    }
  } else if (kind === 'units') {
    const idxName = findColumnIndex(normHeaders, ['nama satuan', 'satuan', 'unit', 'name'], 0);

    for (const r of dataRows) {
      payloadRows.push({
        name: idxName >= 0 ? r[idxName] || '' : '',
      });
    }
  }

  return {
    headers: rawHeaders,
    rawRows: dataRows,
    payloadRows,
  };
}
