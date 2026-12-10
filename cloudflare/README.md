# Buzón de MyMarginalia

La portada de escritorio, la portada móvil y las guías envían sus formularios a `https://comentarios.mymarginalia.net/enviar`. El sitio sigue publicado en GitHub Pages. La API confirma el envío después de guardarlo y no ofrece lectura pública.

## Leer mensajes

En el panel de Cloudflare, abre **D1 → mymarginalia-feedback → Console** y ejecuta la consulta. La fecha se guarda en UTC.

```sql
SELECT recibido_utc, tipo, mensaje, titulo, autor, libro, pagina
FROM mensajes ORDER BY id DESC LIMIT 100;
```

## Mantenimiento

Desde la raíz del repositorio, con Wrangler 4 y la cuenta del proyecto:

```sh
node --test scripts/*.test.mjs
npx wrangler d1 execute mymarginalia-feedback --remote --config cloudflare/wrangler.jsonc --file cloudflare/schema.sql
npx wrangler deploy --config cloudflare/wrangler.jsonc
```

La tabla conserva los mensajes entre despliegues. El Worker limita los envíos por IP sin guardar la dirección en la tabla. Los mensajes anteriores a la migración permanecen con el proveedor original.
