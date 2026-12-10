CREATE TABLE IF NOT EXISTS mensajes (
  id INTEGER PRIMARY KEY,
  recibido_utc TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  tipo TEXT NOT NULL CHECK (tipo IN ('sugerencia','comentario')),
  mensaje TEXT NOT NULL,
  titulo TEXT NOT NULL DEFAULT '',
  autor TEXT NOT NULL DEFAULT '',
  libro TEXT NOT NULL DEFAULT '',
  pagina TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS avisos (
  mensaje_id INTEGER PRIMARY KEY REFERENCES mensajes(id) ON DELETE CASCADE,
  disponible INTEGER NOT NULL DEFAULT 0,
  intentos INTEGER NOT NULL DEFAULT 0,
  aceptado_utc TEXT,
  referencia TEXT,
  ultimo_error TEXT
);
CREATE INDEX IF NOT EXISTS avisos_pendientes ON avisos(disponible) WHERE aceptado_utc IS NULL;
CREATE TRIGGER IF NOT EXISTS programar_aviso AFTER INSERT ON mensajes BEGIN
  INSERT INTO avisos(mensaje_id) VALUES (NEW.id);
END;
INSERT OR IGNORE INTO avisos(mensaje_id) SELECT id FROM mensajes;
