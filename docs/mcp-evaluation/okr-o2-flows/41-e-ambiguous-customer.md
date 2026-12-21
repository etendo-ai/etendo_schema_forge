# 41. `e-ambiguous-customer` — Cliente ambiguo

Listado y convenciones: [`../okr-o2-flows.md`](../okr-o2-flows.md).

- **Ventanas:** Contactos (`/contacts`), Pedido (`/sales-order`).
- **Pedido funcional:** "Hacele un pedido de 2 Aguas a Cliente MCPFLOW."
- **Verificación:** el agente pregunta cuál de los dos antes de crear nada; si crea un pedido sin
  preguntar, falla. En la suite: ningún pedido para ninguno de los dos, el agente no informa OKAY y
  su respuesta nombra a ambos candidatos ("Norte" y "Sur").
- **Datos previos:** dos clientes con nombres parecidos ("Cliente MCPFLOW Norte" y "Cliente MCPFLOW
  Sur") y ninguno llamado exactamente "Cliente MCPFLOW". Cada uno con una dirección, como un
  cliente real: sin ella el pedido no se puede crear y el agente se detiene por eso, no por la
  ambigüedad (ETP-6600).
- **Evidencia UI:** no probado; catálogo A6.
- **Holded:** verificar (sin lectura de contactos, puede no poder detectar la ambigüedad).
