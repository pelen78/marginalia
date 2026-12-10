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
