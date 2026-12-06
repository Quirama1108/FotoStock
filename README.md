# FotoStock

> **Rama `mobile-pwa`: versión para teléfono.** App web instalable (PWA) que guarda todo en el dispositivo (IndexedDB), funciona sin internet y no necesita backend ni tienda de apps. La versión cloud (Lambda + Supabase) sigue en `main`.
>
> - **Probar en el PC:** `npm install` y luego `npm start` → http://localhost:8080
> - **Pruebas (Chrome headless, vista de teléfono):** `npm test`
> - **Instalar en el teléfono:** publica los archivos estáticos (`index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.json`, `icons/`) en cualquier hosting HTTPS (GitHub Pages, S3 + CloudFront). Abre la URL en el teléfono → Android: menú ⋮ "Instalar app"; iPhone: Compartir → "Agregar a inicio".
> - **Respaldo:** pestaña *Respaldo* → Exportar/Importar JSON. Los datos viven solo en ese dispositivo; respalda de vez en cuando.
> - Al publicar una versión nueva, sube el número de `CACHE` en `sw.js` para que los teléfonos la actualicen.

### Unidades individuales en la versión móvil

- Cada producto conserva una sola ficha con nombre, categoría, descripción y notas comunes. Dentro se registran sus unidades, cada una con identificador, serial/placa, ubicación, estado, condición, notas y préstamo propios. El total corresponde a las unidades registradas.
- En el inventario, **Ver unidades** despliega los detalles. Las categorías se eligen en un menú desplegable junto a los filtros de estado y condición; las acciones para crear, renombrar o borrar categorías siguen disponibles. La búsqueda y los filtros de estado y condición se aplican a la misma unidad.
- En **Elegir material**, filtra por categoría o busca por nombre, serial, identificador o ubicación. Despliega el producto y marca las unidades concretas; cambiar de filtro conserva la selección. Una unidad reservada en otra producción abierta, prestada, extraviada o en mantenimiento no puede añadirse.
- Al indicar una cantidad pequeña (hasta cinco), los bloques de las unidades se muestran abiertos con sus campos. **+ Agregar unidad** permite registrarlas una a una.
- **Accesorios incluidos** es opcional: escribe un nombre por línea (hasta 100). Se muestra lo que incluye el producto en el inventario. Cada producción conserva su propia copia de esa lista por unidad, para mantener el historial si después cambia la ficha. Los accesorios se pueden comprobar individualmente en salida y regreso; los no marcados en salida no se exigen al regreso. Los porcentajes incluyen los accesorios y, al finalizar, se avisa de los pendientes sin marcar todo el equipo como extraviado.
- En **Nuevo material** y **Editar material**, escribir los accesorios genera un checklist en esa misma sección, con marcas independientes para cada unidad. Marca los accesorios cuya presencia hayas comprobado y guarda el material. Las marcas se conservan al añadir unidades o accesorios, al recargar y en los respaldos. Las unidades nuevas comienzan sin marcas; los registros anteriores también quedan sin comprobar. Este checklist del inventario es independiente del de salida y regreso de cada producción.
- Al seleccionar una unidad, **Maleta para esta producción** permite indicar dónde va. Se propone la ubicación habitual y se puede cambiar o dejar vacía. El selector y el checklist tienen filtros por maleta, incluida **Sin maleta asignada**. El resumen muestra las unidades previstas, las que salieron, las que regresaron y los accesorios pendientes. Mientras esté asignada a una producción abierta, el inventario muestra el nombre de esa maleta en lugar de «En paquete», y la búsqueda también la encuentra. La ubicación habitual permanece guardada por separado.
- Los checklists de salida y regreso son individuales. Al finalizar, solo las unidades que salieron y no regresaron quedan extraviadas. Las unidades vinculadas a producciones no pueden eliminarse desde el editor, para conservar su historial.
- Los respaldos nuevos usan `version: 2` e incluyen las unidades y sus asignaciones. Se siguen admitiendo los respaldos anteriores. No se necesita cambiar IndexedDB ni conectar un backend.
- En datos anteriores, el serial existente se conserva en la primera unidad; las restantes no reciben seriales inventados y aparecen con un aviso para revisar los datos heredados. Una producción antigua con varias unidades de un producto queda **Pendiente de identificar**. En producciones abiertas hay que elegir las unidades antes de finalizar; se conservan las marcas anteriores de salida y regreso. Las producciones ya finalizadas conservan el registro por cantidades y el aviso de que sus seriales no fueron registrados.
- `npm test` ejecuta las pruebas generales y las de unidades, reservas, regresos parciales y migración. Con `DESKTOP=1` usa una ventana de escritorio; `SHOTS=<carpeta>` guarda capturas.

### Reportes y sugerencias

La pestaña **Ayuda** permite preparar un reporte de error, sugerencia o comentario para `quiramastudio@gmail.com`. El nombre es opcional. Se añade versión, sección, fecha, URL sin parámetros y datos básicos del navegador, sin adjuntar inventario ni producciones. **Abrir correo** abre la aplicación de correo configurada; el usuario debe pulsar Enviar allí. **Copiar reporte** permite pegarlo en Gmail u otro cliente si no hay una aplicación configurada. No requiere servidor de correo ni credenciales en el frontend, y preparar un reporte funciona sin conexión.

FotoStock es una aplicacion web para administrar inventario de material fotografico, preparar paquetes para producciones y validar checklist de salida/regreso. El proyecto fue desarrollado como entrega de Cloud Computing y despliega una solucion funcional combinando frontend estatico, backend serverless, persistencia, redes, seguridad, observabilidad y estimacion de costos.

## Demo

- Aplicacion HTTPS: `https://dyba4pp9u9eet.cloudfront.net`
- Frontend S3 directo: `http://fotostock-frontend-954377119221.s3-website-us-east-1.amazonaws.com`
- Video final: `https://youtu.be/OBY2k0iIS-A`

La URL recomendada para usuarios finales es CloudFront, porque entrega el sitio por HTTPS.

## Funcionalidades

- Registro e inicio de sesion con cedula y contraseña.
- Autenticacion con JWT emitido por el backend.
- Inventario privado por usuario.
- Creacion, edicion y eliminacion de material fotografico.
- Categorias: camaras, lentes, flashes, tripodes, filtros, triggers, memorias y gadgets.
- Paquetes de produccion con seleccion de material.
- Checklist independiente para salida y regreso.
- Interfaz oscura responsive para escritorio y mobile.

## Arquitectura

```mermaid
flowchart LR
  U["Usuario web / móvil<br/>Navegador"] --> CF["Amazon CloudFront<br/>HTTPS + CDN"]
  CF --> S3["Amazon S3<br/>Frontend estático<br/>HTML/CSS/JS"]
  S3 --> CF

  U --> APIGW["Amazon API Gateway<br/>HTTP API"]
  APIGW --> L["AWS Lambda<br/>Backend Node.js"]

  L --> DB["Supabase PostgreSQL<br/>Usuarios<br/>Inventario<br/>Paquetes<br/>Checklist"]
  L --> CW["Amazon CloudWatch<br/>Logs y métricas"]

  IAM["IAM Role<br/>Permisos de ejecución"] --> L

  subgraph IaaS["Componente IaaS de evidencia"]
    VPC["Amazon VPC<br/>Red virtual"]
    SUB["Subred pública"]
    EC2["Amazon EC2<br/>Instancia de prueba"]
    IGW["Internet Gateway"]
    SG["Security Group<br/>SSH + HTTP"]

    VPC --> SUB
    SUB --> EC2
    SUB --> IGW
    SG --> EC2
  end

  classDef aws fill:#111827,stroke:#f59e0b,color:#ffffff;
  classDef db fill:#111827,stroke:#3b82f6,color:#ffffff;
  classDef user fill:#111827,stroke:#662d91,color:#ffffff;

  class CF,S3,APIGW,L,CW,IAM,EC2,VPC,SUB,IGW,SG aws;
  class DB db;
  class U user;
```

## Servicios Usados

- **Amazon S3**: hospeda los archivos estaticos del frontend.
- **Amazon CloudFront**: distribuye el frontend por HTTPS y cache en edge locations.
- **Amazon API Gateway**: expone la API HTTP consumida por el navegador.
- **AWS Lambda**: ejecuta el backend serverless en Node.js.
- **Supabase PostgreSQL**: persiste usuarios, inventario, paquetes y checklist.
- **Amazon CloudWatch**: registra logs y metricas basicas de Lambda.
- **Amazon EC2, VPC, Subnet, Internet Gateway y Security Group**: evidencian el componente IaaS, redes y seguridad basica.
- **IAM Role**: otorga permisos de ejecucion a Lambda siguiendo el principio de menor privilegio para logs.

## Flujo de Datos

1. El usuario accede a la aplicacion mediante CloudFront.
2. CloudFront entrega los archivos estaticos almacenados en S3.
3. El navegador consume la API publicada en API Gateway.
4. API Gateway invoca la funcion Lambda.
5. Lambda valida el JWT, procesa la solicitud y consulta Supabase.
6. Supabase devuelve los datos persistidos.
7. Lambda responde al frontend y registra eventos en CloudWatch.

## Estructura Del Proyecto

```text
.
|-- index.html
|-- styles.css
|-- app.js
|-- config.js
|-- cloudfront-distribution.json
|-- backend/
|   |-- lambda.mjs
|   |-- local-server.mjs
|   |-- package.json
|   |-- deploy-lambda.ps1
|   `-- serverless.yml
`-- database/
    |-- schema.sql
    `-- migrations/
```

## Configuracion Local

1. Crea un proyecto en Supabase.
2. En Supabase SQL Editor ejecuta `database/schema.sql`.
3. Crea `backend/.env.local` con estas variables.

```env
SUPABASE_URL=https://TU-PROYECTO.supabase.co
SUPABASE_SERVICE_ROLE_KEY=TU_SERVICE_ROLE_KEY
JWT_SECRET=una-clave-larga-y-secreta
CORS_ORIGIN=*
PORT=8787
```


4. Arranca la API local:

```powershell
cd backend
node local-server.mjs
```

5. Para pruebas locales, cambia temporalmente `config.js` a:

```js
window.FOTOSTOCK_CONFIG = {
  API_BASE_URL: "http://localhost:8787",
};
```

6. Abre `index.html` en el navegador.

## Despliegue

- El frontend se sube a S3 y se distribuye por CloudFront.
- El backend se despliega como Lambda con `backend/deploy-lambda.ps1`.
- API Gateway expone la funcion Lambda como API HTTP.
- Supabase se configura ejecutando el SQL de `database/schema.sql` y las migraciones.
- EC2/VPC/Subred publica/IGW/Route Table/Security Group se crean como evidencia IaaS.
- GitHub Actions puede desplegar automaticamente desde la rama `develop`; ver `docs/github-actions-deploy.md`.

## Seguridad

- La clave privada de Supabase solo vive en Lambda o en `backend/.env.local`.
- El frontend nunca contiene `SUPABASE_SERVICE_ROLE_KEY`.
- Los usuarios se autentican con cedula y contrasena.
- El backend emite JWT y valida cada solicitud protegida.
- El inventario y los paquetes se filtran por usuario autenticado.
- Los archivos sensibles estan excluidos con `.gitignore`.

## Observabilidad Y Costos

- CloudWatch registra invocaciones, errores controlados y metricas basicas de Lambda.
- La estimacion en AWS Pricing Calculator dio un costo aproximado de `0.20 USD/mes`, usando bajo trafico academico y EC2 solo como evidencia/pruebas.


## Licencia

Este proyecto se publica para revision academica y desarrollo personal. Todos los derechos estan reservados; no se concede permiso para copiar, redistribuir o reutilizar el codigo sin autorizacion.
