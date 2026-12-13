# Mahifrenos Tandazo: facturación electrónica SRI

El sistema emite **facturas electrónicas reales**. Hace todo el ciclo:

- Genera el XML de la factura (versión 1.1.0).
- Lo firma con XAdES-BES usando tu certificado `.p12`.
- Lo envía a los servicios web *offline* del SRI.
- Consulta la autorización y guarda el XML autorizado.
- Genera el RIDE en PDF y lo envía por correo al cliente.

Todo sigue la **Ficha Técnica de Comprobantes Electrónicos Esquema Offline v2.34** del SRI.

> Una factura **solo** aparece como "Autorizada" cuando el SRI responde `AUTORIZADO`. Mientras no haya respuesta, queda pendiente y el sistema reintenta solo.

---

## 1. Qué cambió en el sistema

| Antes | Ahora |
|---|---|
| Página que guardaba todo en el navegador (`localStorage`) | Servidor Node.js + base de datos (PostgreSQL en la nube, SQLite en local) |
| Contraseñas visibles en el navegador y botón "Modo demo" | Contraseñas cifradas (bcrypt), sesión con token, bloqueo tras 5 intentos fallidos, roles |
| "Notas de venta" internas (NV-0001) | **Facturas electrónicas** con numeración `001-001-000000001` |
| IVA único para todo | Tarifa de IVA por producto (15 %, 0 %, 5 %, no objeto, exento) |
| Auditoría en el navegador | Auditoría en el servidor (usuario, acción, IP) |

Siguen funcionando sin cambios: proformas, productos, inventario y kardex, clientes, caja, reportes e instalación como app. Las notas de venta antiguas se conservan como "Nota interna (anterior)".

**Estructura**

```
public/index.html        Interfaz (la misma app, ahora conectada al servidor)
public/logo.png          Logo (antes estaba incrustado en el HTML)
server/src/sri/          Núcleo SRI: catálogos, clave de acceso, XML, firma, SOAP, emisión, RIDE
server/src/routes/       API (autenticación, usuarios, comprobantes, configuración)
server/test/             Pruebas automatizadas (npm test)
server/scripts/          Respaldo de la base de datos
```

---

## 2. Lo que tú debes proporcionar

1. **RUC activo**, con su razón social, dirección matriz y establecimientos tal como constan en el SRI.
2. **Habilitación como emisor electrónico** en SRI en Línea. Esto lo hace el contribuyente.
3. **Certificado de firma electrónica `.p12`** vigente y su contraseña. Lo emite una entidad acreditada (Banco Central, Security Data, ANF, Uanataca, etc.).
4. **Hosting** para el servidor y la base de datos. Ver la sección 5.
5. **Correo SMTP** para enviar las facturas a los clientes (opcional). Por ejemplo, una cuenta de Gmail/Google Workspace con contraseña de aplicación, o un servicio transaccional.

**Nunca** envíes el `.p12` ni su contraseña por chat o correo. Se cargan directamente en la pantalla de Configuración. El servidor los guarda cifrados con AES-256-GCM y **no los vuelve a mostrar**.

---

## 3. Ejecutar en tu computadora (pruebas)

Requisitos: Node.js 20 o superior.

```powershell
cd server
npm install
copy .env.example .env
```

Edita `server/.env`:

- `NODE_ENV=development`
- `JWT_SECRET` y `MASTER_KEY`: valores largos y aleatorios. Puedes generarlos con:
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- `ADMIN_INITIAL_PASSWORD`: la contraseña inicial del usuario `admin`.
- Deja `DATABASE_URL` vacío para usar SQLite local.

Inicia el servidor:

```powershell
npm start
```

Abre http://localhost:3000 e ingresa con `admin` y la contraseña de `ADMIN_INITIAL_PASSWORD`. Cámbiala desde **🔑 Cambiar contraseña**.

Si antes usabas la versión anterior en ese navegador, el sistema te ofrecerá **importar** esos datos (productos, clientes, inventario, caja). Las contraseñas antiguas no se importan.

Para ejecutar las pruebas automatizadas:

```powershell
npm test
```

---

## 4. Configuración del SRI (Configuración → Facturación electrónica SRI)

1. **Datos del contribuyente:** RUC, razón social, nombre comercial, dirección matriz y régimen (General, RIMPE Emprendedor o RIMPE Negocio Popular). Si aplica, también obligado a llevar contabilidad, número de contribuyente especial y número de agente de retención. Deja el **Ambiente** en **Pruebas**.
2. **Certificado:** selecciona tu `.p12` y escribe su contraseña. El sistema muestra el titular y la fecha de vencimiento, y avisa en rojo cuando faltan menos de 30 días.
3. **Establecimientos:** el código (`001`) y la dirección de cada uno, según tu RUC.
4. **Puntos de emisión:** por ejemplo `001`, "Caja 1". Si ya emitías facturas electrónicas con otro sistema desde ese punto, escribe el **siguiente secuencial**. El sistema no permite retroceder la numeración.
5. **Probar conexión:** verifica que los servicios del SRI responden y que el certificado está vigente.

### Ambiente de pruebas
- Las facturas de pruebas **no tienen validez tributaria** y su numeración es independiente de la de producción.
- Para certificar tu sistema, emite varias facturas de prueba: a consumidor final, con cédula, con RUC, con IVA 15 % y 0 %, con descuentos y con distintas formas de pago. Revisa en **🏛 Comprobantes SRI** que todas queden "Autorizadas".
- Si el SRI devuelve errores, aparecen en la columna "Mensajes del SRI" y en **Ver logs de integración**.

### Pasar a producción
1. Confirma en SRI en Línea que tu RUC está habilitado para emitir en **producción**.
2. En Configuración, cambia **Ambiente** a **Producción** y guarda. El sistema pide confirmación.
3. Emite una primera factura real de bajo valor y verifica su validez en el portal del SRI.

---

## 5. Publicar en la nube (ejemplo con Render)

1. Sube este repositorio a GitHub. **Nunca** subas `server/.env` ni archivos `.p12`: el `.gitignore` ya los excluye.
2. En Render, crea una base de datos **PostgreSQL** y copia su *Internal Database URL*.
3. Crea un **Web Service** a partir del repositorio con:
   - Root directory: `server`
   - Build command: `npm install`
   - Start command: `npm start`
   - Variables de entorno:
     - `NODE_ENV=production`
     - `DATABASE_URL=<la URL de PostgreSQL>`
     - `JWT_SECRET`, `MASTER_KEY` y `ADMIN_INITIAL_PASSWORD`: valores aleatorios largos
     - `SMTP_*`, si usarás correo
4. Abre la URL que te da Render, con HTTPS. Desde ahí funciona en cualquier PC o celular del local.
5. **Guarda `MASTER_KEY` en un lugar seguro.** Si se pierde, tendrás que volver a cargar el certificado. Las facturas no se pierden.

Railway, Fly.io o un VPS sirven igual: solo hace falta Node.js 20 o superior, PostgreSQL y las mismas variables.

### Copias de seguridad
- Activa los **respaldos automáticos** de PostgreSQL en tu hosting.
- Respaldo manual de toda la base de datos: `npm run respaldo` (crea `backups/respaldo-*.json`). Contiene datos tributarios y personales, así que guárdalo cifrado.
- En Configuración hay un botón que descarga un respaldo de productos, clientes, inventario y caja.
- **Debes conservar los comprobantes electrónicos durante el plazo que exige la normativa tributaria.** El sistema los guarda en la tabla `comprobantes` (XML firmado y XML autorizado).

---

## 6. Cómo funciona la emisión

1. El vendedor cobra en **Facturas → Nueva factura**.
2. El servidor valida los datos:
   - Cédula y RUC.
   - Límite de **USD 50** para consumidor final. Se configura con `SRI_LIMITE_CONSUMIDOR_FINAL` por si cambia la norma.
   - Tarifas de IVA y formas de pago.
3. Asigna el secuencial en una transacción y genera la clave de acceso de 49 dígitos con módulo 11.
4. Arma el XML y lo firma.
5. Envía el XML a **RecepcionComprobantesOffline**. Si la respuesta es `RECIBIDA`, espera unos segundos (es configurable) y consulta **AutorizacionComprobantesOffline**.
6. Estados posibles:
   - **Autorizada:** guarda el número y la fecha de autorización y el XML autorizado, y envía el correo si el cliente tiene uno registrado.
   - **Pendiente** (sin conexión o en proceso en el SRI): el sistema reintenta cada minuto con espera creciente, hasta 30 intentos. Esto cubre la contingencia por caídas de internet o del SRI.
   - **Devuelta / No autorizada:** muestra el motivo. Un administrador la corrige y la **reenvía con la misma clave y el mismo secuencial**, como indica la ficha técnica (5.10).
7. **Protección contra duplicados:** cada venta lleva una clave única, así que un doble clic o un reintento nunca crea dos facturas. Además, la base de datos impide repetir un secuencial o una clave de acceso.

Las URL de los servicios del SRI (pruebas: `celcer.sri.gob.ec`, producción: `cel.sri.gob.ec`) se tomaron de la ficha técnica y se verificaron contra el WSDL publicado.

---

## 7. Lo que el sistema NO hace (lo hace el contribuyente)

- **Anular una factura autorizada.** Se solicita en *SRI en Línea → Anulación de comprobantes electrónicos* y el receptor debe aceptarla. Según la Resolución NAC-DGERCGC25-00000017, desde 2026 las facturas a consumidor final ya no se pueden anular y corresponde emitir una nota de crédito. Verifica el texto vigente. En el sistema, "Registrar anulación" solo devuelve el stock después de que la anulación fue aceptada en el SRI.
- **Presentar declaraciones** (formularios 104 y 103, ATS). El reporte "Ventas autorizadas por tarifa de IVA" sirve de apoyo, pero la declaración la presentas tú o tu contador.
- **Habilitarte como emisor electrónico y obtener el certificado de firma.**

---

## 8. Pendiente para las siguientes fases

Estas funciones **todavía no están implementadas**:

- **Fase 2:** notas de crédito (04), notas de débito (05), comprobantes de retención (07, si eres agente de retención), liquidaciones de compra (03) y guías de remisión (06). El núcleo de firma, clave de acceso y envío ya sirve para estos documentos; falta el XML de cada uno y sus pantallas.
- **Fase 3:** módulo de compras, reportes de compras y el ATS, si estás obligado a presentarlo.
- **Mejoras técnicas recomendadas:**
  - Compilar la interfaz en lugar de usar Babel en el navegador, para eliminar `unsafe-eval` de la política de seguridad.
  - Pasar inventario y caja a tablas propias. Hoy se guardan como un documento versionado con control de conflictos.
  - Validar el XML contra los XSD oficiales antes de enviarlo.

---

## 9. Lista de verificación antes de producción

- [ ] `NODE_ENV=production` y secretos aleatorios en `JWT_SECRET` y `MASTER_KEY`
- [ ] Contraseña de `admin` cambiada; un usuario por persona; vendedores con rol "Vendedor"
- [ ] HTTPS activo (los hostings mencionados lo incluyen)
- [ ] Respaldos automáticos de PostgreSQL activados
- [ ] Datos del emisor revisados contra el RUC
- [ ] Certificado vigente cargado y "Probar conexión" en verde
- [ ] Facturas de prueba autorizadas en el ambiente de pruebas, de todos los tipos que usarás
- [ ] Productos con la tarifa de IVA correcta y precios **sin IVA**
- [ ] Clientes con cédula o RUC válidos y su correo
- [ ] Ambiente cambiado a **Producción** y primera factura real verificada en el portal del SRI
