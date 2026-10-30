# ETP-5977: demo NEO con curl

> La evidencia de ejecución que sigue corresponde al primer corte Product-only (2026-10-29).
> La implementación en curso usa `attributeValue` con `recordId` polimórfico. Para probar cualquier
> entidad, primero consultar `GET /sws/neo/attribute-definition/attributeDefinition?attributeTargets=true`,
> elegir `tableId` y `url` de la entidad, y enviar `table` en la definición. `POST`/`PUT` de valores
> usan `recordId` y `attributeDefinition` en `/sws/neo/attribute-definition/attributeValue`.
> El vínculo `recordId` no tiene FK a la entidad de negocio: la validación de existencia y tenant se
> realiza contra la tabla DAL resuelta desde AD metadata en cada escritura. Los tipos del POC son T/N/D/L.

Demo ejecutada el 2026-10-29 contra `http://localhost:8082/etendo`, autenticando con SWS JWT. El token no se guarda en este documento.

Preparación de la sesión (la respuesta del login local viene en ISO-8859-1):

```bash
BASE=http://localhost:8082/etendo
: "${SWS_USERNAME:?Set SWS_USERNAME in your environment}"
: "${SWS_PASSWORD:?Set SWS_PASSWORD in your environment}"
TOKEN=$(jq -n --arg username "$SWS_USERNAME" --arg password "$SWS_PASSWORD" \
  '{username:$username,password:$password}' \
  | curl -sS -X POST "$BASE/sws/login" \
      -H 'Content-Type: application/json' --data-binary @- \
  | iconv -f ISO-8859-1 -t UTF-8 | jq -r .token)
```

## 1. Crear el campo configurable

```bash
curl -sS -X POST "$BASE/sws/neo/attribute-definition/attributeDefinition" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"searchKey":"ETP5977_CURL_DEMO_20261029_METRIC","name":"Demo Curl Rating","table":"208","dataType":"N","mandatory":false,"sequenceNumber":991}'
```

Resultado: HTTP `200`, definición `Demo Curl Rating`, id `8C28F4F724C7407D8CC59E69711969EC`, tipo numérico (`N`), tabla Product (`M_Product`).

Se acotó la definición a la categoría `Alcoholic`:

```bash
curl -sS -X POST "$BASE/sws/neo/attribute-definition/categoryScope" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"attributeDefinition":"8C28F4F724C7407D8CC59E69711969EC","productCategory":"DC7F246D248B4C54BFC5744D5C27704F"}'
```

Resultado: HTTP `200`, scope creado para `Alcoholic`.

## 2. CRUD de un valor

Product `DA7FC1BB3BA44EC48EC1AB9C74168CED` (`Cerveza Ale 0,5L`), definición `8C28F4F724C7407D8CC59E69711969EC`.

```bash
# Create: numberValue=5
curl -sS -X POST "$BASE/sws/neo/product/productAttributeValue" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"product":"DA7FC1BB3BA44EC48EC1AB9C74168CED","attributeDefinition":"8C28F4F724C7407D8CC59E69711969EC","numberValue":5}'

# Read
curl -sS "$BASE/sws/neo/product/productAttributeValue/B725FA34AED44948A34BD09692D3AAE6" \
  -H "Authorization: Bearer $TOKEN"

# Update: PUT with the current `updated` value returned by GET
curl -sS -X PUT "$BASE/sws/neo/product/productAttributeValue/B725FA34AED44948A34BD09692D3AAE6" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"id":"B725FA34AED44948A34BD09692D3AAE6","updated":"2026-10-29T08:07:10-03:00","product":"DA7FC1BB3BA44EC48EC1AB9C74168CED","attributeDefinition":"8C28F4F724C7407D8CC59E69711969EC","numberValue":6}'

# Delete
curl -sS -X DELETE "$BASE/sws/neo/product/productAttributeValue/B725FA34AED44948A34BD09692D3AAE6" \
  -H "Authorization: Bearer $TOKEN"
```

Observed: POST/GET/PUT/DELETE each returned HTTP `200`; PUT changed `numberValue` from `5` to `6`; a GET after DELETE returned `data: []`. This temporary CRUD row was deleted.

## 3. Filter por rango y sort

Se dejaron cinco valores de demo para probar consultas con más de un resultado:

| Product | Valor |
|---|---:|
| Cerveza Ale 0,5L | 5 |
| Vino Tinto 0,75L | 2 |
| Cerveza Lager 0,5L | 9 |
| Vino Rosado 0,75L | 7 |
| White wine | 4 |

Filtro inclusivo de `4` a `8`, con conteo exacto:

```bash
curl -sS -G "$BASE/sws/neo/product/product" \
  -H "Authorization: Bearer $TOKEN" \
  --data-urlencode 'attrFilterDef=8C28F4F724C7407D8CC59E69711969EC' \
  --data-urlencode 'attrFilterMin=4' --data-urlencode 'attrFilterMax=8' \
  --data-urlencode '_startRow=0' --data-urlencode '_endRow=10' \
  --data-urlencode '_noCount=false'
```

Observed: HTTP `200`, `totalRows=3`: White wine, Vino Rosado 0,75L y Cerveza Ale 0,5L.

Orden descendente, primera página de cinco:

```bash
curl -sS -G "$BASE/sws/neo/product/product" \
  -H "Authorization: Bearer $TOKEN" \
  --data-urlencode 'attrSortDef=8C28F4F724C7407D8CC59E69711969EC' \
  --data-urlencode 'attrSortDir=desc' \
  --data-urlencode '_startRow=0' --data-urlencode '_endRow=4' \
  --data-urlencode '_noCount=false'
```

Observed: HTTP `200`, `totalRows=40`; los cinco primeros fueron Cerveza Lager (9), Vino Rosado (7), Cerveza Ale (5), White wine (4) y Vino Tinto (2). Los otros productos sin valor quedan después, con desempate por id.

## Estado de datos

Quedan en la base local la definición, su scope de categoría y los cinco valores de consulta descritos arriba. La fila temporal usada para CRUD fue borrada. Para repetir esta demo, crear otra definición con un `searchKey` único y reemplazar su id en los requests.
