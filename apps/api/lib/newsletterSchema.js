const tables = {
  newsletter_images: `
    CREATE TABLE IF NOT EXISTS newsletter_images (
      id CHAR(64) CHARACTER SET ascii PRIMARY KEY,
      bytes MEDIUMBLOB NOT NULL
    ) ENGINE=InnoDB`,
  newsletter_entries: `
    CREATE TABLE IF NOT EXISTS newsletter_entries (
      id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      kind ENUM('blog','issue') NOT NULL,
      slug VARCHAR(190) NOT NULL,
      source_key VARCHAR(255) CHARACTER SET ascii NULL,
      draft JSON NOT NULL,
      published JSON NULL,
      public_date DATETIME(3) NULL,
      revision INT UNSIGNED NOT NULL DEFAULT 1,
      UNIQUE KEY newsletter_slug (kind, slug),
      UNIQUE KEY newsletter_source (source_key),
      KEY newsletter_public (kind, public_date, id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  newsletter_public_images: `
    CREATE TABLE IF NOT EXISTS newsletter_public_images (
      entry_id INT UNSIGNED NOT NULL,
      image_id CHAR(64) CHARACTER SET ascii NOT NULL,
      PRIMARY KEY (entry_id, image_id),
      KEY newsletter_image_refs (image_id),
      FOREIGN KEY (entry_id) REFERENCES newsletter_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (image_id) REFERENCES newsletter_images(id)
    ) ENGINE=InnoDB`
};

export async function checkNewsletterSchema(pool) {
  const [rows] = await pool.query(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)',
    [Object.keys(tables)]
  );
  const missing = Object.keys(tables).filter(name => !rows.some(row => row.name === name));
  return { ready: missing.length === 0, missing };
}

export async function migrateNewsletter(pool) {
  for (const statement of Object.values(tables)) await pool.query(statement);
  return checkNewsletterSchema(pool);
}
