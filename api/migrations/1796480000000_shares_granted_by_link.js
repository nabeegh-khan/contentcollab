/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined;

/**
 * A share opened from a link (ARCHITECTURE D46) points at the link share it came from, so revoking the
 * link removes every share redeemed from it. Expand only (D24): one nullable column, nothing existing
 * changes, and the code before it runs against the new schema.
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const up = (pgm) => {
    pgm.sql(`
        ALTER TABLE shares
            ADD COLUMN granted_by_link_id UUID REFERENCES shares(id) ON DELETE CASCADE;

        CREATE INDEX shares_granted_by_link_id_idx
            ON shares (granted_by_link_id);
    `);
};

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 */
export const down = (pgm) => {
    pgm.sql(`
        DROP INDEX shares_granted_by_link_id_idx;
        ALTER TABLE shares DROP COLUMN granted_by_link_id;
    `);
};
