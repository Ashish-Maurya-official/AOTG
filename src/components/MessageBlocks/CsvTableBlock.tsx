import React, { memo, useCallback, useMemo, useState } from 'react';
import { StructuredTableCard } from './TableBlock';

interface CsvTableBlockProps {
    content: string;
    language?: string;
    title?: string;
}

const parseDelimitedData = (raw: string, delimiter: string): string[][] => {
    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = '';
    let inQuotes = false;

    const input = raw.replace(/\r\n/g, '\n').trim();
    if (!input) return rows;

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];

        if (inQuotes) {
            if (ch === '"') {
                if (input[i + 1] === '"') {
                    currentField += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                currentField += ch;
            }
            continue;
        }

        if (ch === '"') {
            inQuotes = true;
            continue;
        }

        if (ch === delimiter) {
            currentRow.push(currentField.trim());
            currentField = '';
            continue;
        }

        if (ch === '\n') {
            currentRow.push(currentField.trim());
            if (currentRow.some((cell) => cell.length > 0)) {
                rows.push(currentRow);
            }
            currentRow = [];
            currentField = '';
            continue;
        }

        currentField += ch;
    }

    currentRow.push(currentField.trim());
    if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
    }

    return rows;
};

const CSV_TOGGLE_OPTIONS = [
    { key: 'table', label: 'Table' },
    { key: 'raw', label: 'Raw' },
];

const CsvTableBlock: React.FC<CsvTableBlockProps> = memo(({ content, language, title }) => {
    const [viewMode, setViewMode] = useState<'table' | 'raw'>('table');

    const delimiter = useMemo(() => {
        if (language === 'tsv') return '\t';
        const firstLine = content.split('\n')[0] || '';
        if (!firstLine.includes(',') && firstLine.includes('\t')) {
            return '\t';
        }
        return ',';
    }, [content, language]);

    const parsed = useMemo(() => {
        const rows = parseDelimitedData(content, delimiter);
        if (rows.length === 0) return null;
        const headers = rows[0];
        const body = rows.slice(1);
        return { headers, body };
    }, [content, delimiter]);

    const handleSelectToggle = useCallback((key: string) => {
        setViewMode(key === 'raw' ? 'raw' : 'table');
    }, []);

    if (!parsed) {
        return null;
    }

    const kindLabel = language === 'tsv' || delimiter === '\t' ? 'TSV' : 'CSV';
    const rowWord = parsed.body.length === 1 ? 'row' : 'rows';
    const headerTitle = title
        ? `${kindLabel} · ${title} · ${parsed.body.length} ${rowWord}`
        : `${kindLabel} · ${parsed.body.length} ${rowWord}`;

    return (
        <StructuredTableCard
            headers={parsed.headers}
            rows={parsed.body}
            titleLabel={headerTitle}
            copyPayload={content}
            copyLabel="Copy CSV"
            plainCells
            rawContent={content}
            toggleOptions={CSV_TOGGLE_OPTIONS}
            selectedToggle={viewMode}
            onSelectToggle={handleSelectToggle}
        />
    );
});

export default CsvTableBlock;
