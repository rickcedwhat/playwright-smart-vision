/** Geometry in the coordinate space of the snapshot provider. */
export interface TableRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TableColumn {
  name: string;
  headerBounds: TableRect;
}

export interface TableCell {
  column: string;
  text: string;
  bounds: TableRect;
  /** Recognition confidence from 0 to 1. Null means the reader could not reliably assign text to this cell. */
  confidence?: number | null;
}

export interface TableRow {
  bounds: TableRect;
  cells: readonly TableCell[];
}

export interface TableSnapshot {
  bounds: TableRect;
  columns: readonly TableColumn[];
  rows: readonly TableRow[];
  warnings: readonly string[];
}

/** A backend resolves a fresh view of the visible table on every call. */
export interface TableStrategy {
  snapshot(): Promise<TableSnapshot>;
}

export interface TableCellQuery {
  read(): Promise<TableCell>;
  innerText(): Promise<string>;
}

export interface TableRowQuery {
  read(): Promise<TableRow>;
  getCell(column: string): TableCellQuery;
}

export interface Table {
  snapshot(): Promise<TableSnapshot>;
  getRow(filter: Readonly<Record<string, string>>): TableRowQuery;
}

/** Compose visible-row queries without taking a dependency on Playwright or OCR. */
export function createTable(strategy: TableStrategy): Table {
  const snapshot = () => strategy.snapshot();
  return {
    snapshot,
    getRow(filter) {
      const entries = Object.entries(filter);
      if (!entries.length || entries.some(([, value]) => typeof value !== 'string' || !value.trim())) {
        throw new Error('A table row filter needs at least one column with a nonempty value.');
      }
      const description = entries.map(([column, value]) => `${column} = ${JSON.stringify(value)}`).join(', ');
      const resolveRow = (current: TableSnapshot) => {
        for (const [column] of entries) assertColumn(current, column);
        const matches = current.rows.filter(row => entries.every(([column, expected]) =>
          row.cells.some(cell => cell.column === column && cell.confidence !== null && cell.text === expected)));
        if (matches.length !== 1) {
          const warning = current.warnings[0];
          throw new Error(`Expected one visible table row for ${description}; found ${matches.length}.${warning ? ` ${warning}` : ''}`);
        }
        return matches[0]!;
      };
      return {
        read: async () => resolveRow(await snapshot()),
        getCell(column) {
          const read = async () => {
            const current = await snapshot();
            assertColumn(current, column);
            const cell = resolveRow(current).cells.find(value => value.column === column);
            if (!cell) throw new Error(`Column "${column}" has no cell in the selected row.`);
            return cell;
          };
          return {
            read,
            async innerText() {
              const cell = await read();
              if (cell.confidence === null) throw new Error(`No reliable text read for table column "${column}" in the selected row.`);
              return cell.text;
            },
          };
        },
      };
    },
  };
}

function assertColumn(snapshot: TableSnapshot, column: string): void {
  if (!snapshot.columns.some(entry => entry.name === column)) {
    throw new Error(`Unknown table column "${column}".`);
  }
}
