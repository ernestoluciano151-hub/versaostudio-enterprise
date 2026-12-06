# Capacidade da VPS — Hetzner CPX32 (servidor oficial)

O VersaoStudio Enterprise corre **só** na CPX32 que a Versão Digital LDA já tem. Não se contrata
nem se recomenda outra VPS, nem um upgrade, sem métricas reais que o justifiquem e sem autorização
expressa do responsável. Qualquer aumento de custo é apresentado antes.

## 1. Recursos medidos (2026-11-16, no próprio servidor)

| Recurso | Valor real | Nota |
|---|---|---|
| Plano | CPX32 (indicado pelo responsável) | O nome do plano não é visível de dentro do servidor; os recursos medidos são consistentes com ele |
| Localização | Falkenstein (`fsn1-dc14`) | Metadados da Hetzner |
| CPU | 4 vCPU AMD EPYC (Genoa), x86_64, KVM | `lscpu` |
| RAM | 7,7 GiB | `free -m` |
| Swap | 2 GiB (`/swapfile`), sem uso | `swapon` |
| Disco | **152 GB** (`/dev/sda1` ext4, 150 G utilizáveis) | O responsável indicou 120 GB; o disco real é maior |
| Sistema | Ubuntu 26.04.1 LTS, kernel 7.0 | Actualizações automáticas de segurança activas |
| Docker | Engine 29.9.3, Compose v5.7.1, armazenamento de imagens no containerd | `/etc/docker/daemon.json`: logs json-file 10 MB × 5, `live-restore` |

**Serviços em execução:**
- No sistema:
  - Docker e containerd;
  - SSH (só chave);
  - fail2ban e UFW (22/80/443);
  - cron;
  - chrony;
  - unattended-upgrades;
  - agente da Hetzner (`qemu-guest-agent`).
- Nos contentores: `app`, `postgres`, `redis`, `nginx`, `certbot`.

Nada mais.

## 2. Ocupação do disco

| Parte | Espaço | Política |
|---|---|---|
| Sistema operativo (`/usr`, apt) | ~2,0 GB | `unattended-upgrades`; cache do apt limpa pelo próprio apt |
| Imagens e cache de build (`/var/lib/containerd`) | 8,5 GB, dos quais 6,1 GB de cache de build | Cada deploy mantém **5 imagens** por repositório, apaga as sem nome e corta a cache de build própria a **3 GB** (a partilhada com as imagens guardadas sai com elas; P-25, 05/12) |
| Dados do Docker (`/var/lib/docker`) | 0,9 GB | — |
| Volume do PostgreSQL | 67 MB | **Nunca é limpo**: dados persistentes |
| Volumes do Redis e certificados | < 1 MB | **Nunca são limpos** |
| Cópias locais | 1,6 MB | 14 dias no servidor; 35 dias no R2, cifradas |
| Logs do sistema | 159 MB (journal 122 MB) | Journal com tecto de 1 GB e 10 GB sempre livres; 3 meses |
| Logs dos contentores | — | 10 MB × 5 por contentor (Docker) |
| Logs próprios (`backup.log`, monitorização) | KB | logrotate semanal, 12 semanas |
| **Livre** | **131 GB (90 %)** | Folga para actualizações e builds: sempre ≥ 20 % (alerta aos 80 %) |

## 3. Dimensionamento dos serviços (7,7 GiB de RAM)

| Serviço | Limite | Afinação | Uso medido |
|---|---|---|---|
| PostgreSQL 16 | 2 GiB | `shared_buffers` 1 GB, `effective_cache_size` 3 GB, `work_mem` 16 MB, `max_connections` 60 | 70 MiB |
| Next.js | 2 GiB | heap 1 536 MB | 133 MiB |
| Redis 7 | 384 MiB | `maxmemory` 256 MB, `noeviction`, AOF | 4 MiB |
| Nginx / certbot | 128 MiB cada | — | 8 / 2 MiB |
| ClamAV (`clamav`, fase 8) | 1 750 MiB (`CLAMAV_MEM_LIMIT`) | `ConcurrentDatabaseReload no` (sem segunda base em memória ao actualizar); `freshclam` com `TestDatabases no` | **969 MiB no servidor** (20/11, em repouso, depois do deploy de `3b650a5`); 962 MiB localmente |
| Verificador (`file-scanner`, fase 8) | 256 MiB | heap 160 MB; um ficheiro de cada vez, em blocos | **85 MiB no servidor** (20/11, em repouso) |
| **Soma dos limites** | **≈ 6,6 GiB** | Os limites não são reservas: o uso real somava 1,6 GiB antes da fase 8 e deve ficar perto de 2,7 GiB com o ClamAV. O `monitor.sh` avisa abaixo de 15 % de RAM disponível. Um build no deploy (~2 GB) com tudo a correr continua a caber | 1,6 GiB usados no total antes da fase 8; **2,5 GiB depois** (20/11: `free` 2 522 MiB usados, 5 217 MiB disponíveis, swap 0) |

**Disco da fase 8:** assinaturas do ClamAV no volume `clamav_db` (113 MB medidos localmente; 112 MB no servidor a 20/11; disco a 9 % de 150 GB);
temporários no volume `clamav_tmp`, até 2 GB **só durante** uma análise (`MaxScanSize` 2000 MiB desde o ADR-023; era 4000 MiB) (o clamd apaga-os no fim e o
arranque do contentor esvazia o que sobrar). O `verify.sh` mede os dois e confirma que a app e o
verificador têm a camada gravável vazia (ST-8.4).

**Decisão: manter os valores actuais.** Correspondem aos recursos reais. Com uma base de 67 MB e
quase sem carga, não há métrica que justifique mudar. A revisão faz-se com os dados da
monitorização (§4):
- **Postgres:** subir `shared_buffers` quando a base passar dos ~2 GB ou a taxa de acerto da cache
  descer abaixo de 99 %.
- **App:** dar mais memória à app se o uso passar de 70 % do limite.
- **Workers:** quando existirem tarefas assíncronas (filas no Redis), correm num contentor próprio
  com limite de memória próprio, dentro destas folgas.

### 3.1 Armazenamento medido em produção (fase 9, 21 e 22/11)

Envios reais pela interface, com um projecto «[TESTE]» já limpo
([QA](../QUALITY-ASSURANCE.md), secção «Fase 9»):

| Medição | Resultado |
|---|---|
| 4,9 GB e 3 × 1 GB enviados (7,9 GB) | Saída da VPS +25 MB, disco igual, `/tmp` da app 40 B: os bytes foram do browser para o R2 |
| Velocidade do envio | ~0,56 MB/s, igual em todos: o limite é a ligação de quem envia (~4,5 Mbit/s), não a VPS |
| Entrada da VPS no mesmo período | +10,96 GB: as leituras do verificador (cada ficheiro lido uma vez do R2, os ZIPs duas) |
| SHA-256 de 4,9 GB no verificador | 121,5 s (sem análise antivírus: acima de 2 GB) |
| Resposta do clamd a 1 GB depois do fim do envio | 127,3 s e 124,2 s (o verificador espera 120 s + 250 ms por MiB desde `e5ee27c`, falha 21) |

**Não medido:** CPU e RAM durante os envios (o amostrador tinha terminado) e vários utilizadores a
enviar ao mesmo tempo. Medir quando houver uso real; o `monitor.sh` avisa entretanto (§4).

## 4. Monitorização

- **Recolha:** `deploy/monitor.sh` corre a cada 5 min (cron do `deploy`, instalado por
  `deploy/system/apply.sh`).
  - Recolhe disco, RAM, swap, carga, memória por contentor, espaço do Docker, saúde dos
    contentores, reinícios e idade da última cópia.
  - Escreve em `/opt/versaostudio/monitoring/metrics-AAAA-MM-DD.csv`, guardado 90 dias.
- **Alertas** em `/opt/versaostudio/monitoring/alerts.log`:

  | Sinal | Aviso | Crítico |
  |---|---|---|
  | Disco usado | ≥ 80 % | ≥ 90 % |
  | RAM disponível | < 15 % | — |
  | Swap usada | > 50 % | — |
  | Carga a 5 min | > 2 × CPUs | — |
  | Contentor | reinício inesperado | parado ou `unhealthy` |
  | Última cópia diária | — | mais de 26 h |

- **`deploy/checks/verify.sh` falha se:**
  - a monitorização tiver parado há mais de 10 min;
  - houver um alerta crítico nas últimas 24 h;
  - o disco estiver acima de 80 %;
  - a RAM disponível estiver abaixo de 15 %;
  - a cache de build própria (`Reclaimable` no `docker system df`) passar de 5 GB. A partilhada com as imagens
    não conta: são as camadas das imagens guardadas, já limitadas a 5 por repositório.
- **A consola da Hetzner** mostra CPU, disco e rede do servidor sem custo adicional.
- **Por fazer:** um aviso activo (e-mail ou WhatsApp) quando surge um alerta. Depende do fornecedor
  de e-mail (Resend), por configurar. Até lá, os alertas aparecem no `verify.sh` e em `alerts.log`.

## 5. Crescimento

1. **Primeiro, usar a CPX32:** afinar a memória (§3) e limpar de forma mais agressiva só o que não
   são dados.
2. **Os ficheiros grandes** (masters, vídeo, áudio) vão para o **Cloudflare R2**, nunca para o disco
   da VPS. O disco fica para a base, as imagens e os logs.
3. **Um upgrade, um volume Hetzner ou outra VPS** só se propõem com métricas que os mostrem
   necessários, por exemplo:
   - disco acima de 80 % depois das limpezas;
   - RAM disponível abaixo de 15 % de forma continuada;
   - carga sustentada acima do número de CPUs.

   Cada proposta leva o custo mensal e precisa de autorização do responsável.
