/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * When a comment's body was last changed (ARCHITECTURE D51), so the page can mark it "(edited)".
 * updated_at cannot say it: a resolve also sets updated_at on the thread root. Expand only (D24):
 * one nullable column with no default, nothing existing changes, and the code before it runs
 * against the new schema.
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
    pgm.sql(`
        ALTER TABLE comments
            ADD COLUMN edited_at TIMESTAMPTZ;
    `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
    pgm.sql(`
        ALTER TABLE comments DROP COLUMN edited_at;
    `);
};
