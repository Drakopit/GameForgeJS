# Orçamento de passos fixos e simulação secundária (PBD) por quadro

Fase 2 da auditoria da Mistfen Swamp 3D (MF-03; GameForgeJS.Demos `docs/AUDITORIA-MISTFEN-2026-12-22.md`).

## Problema

Os laços de jogo (`Engine`, o laço estático usado pelo `BootstrapGame`, e `Game`, a sessão) recuperavam passos fixos de 1/60 s até 0,25 s de atraso, ou seja, até 15 passos por quadro. Na Mistfen, cada passo custava ~7,9 ms de PBD (114 corpos `HairStrands` de musgo pendurado). Além disso, `HairStrands.Sync` reescrevia a malha a cada passo. Um quadro de T ms devia T / 16,7 passos, e esses passos alongavam o quadro seguinte. É a espiral medida na RTX 3060: CPU(T) ≈ 36 + 0,47·T ms, cerca de 4 passos por quadro, 14 FPS mesmo com a GPU folgada.

Os corpos PBD eram simulados sempre, mesmo fora da vista. Suas malhas tinham `frustumCulled: false` e entravam em todos os passes, inclusive nas 6 faces da sombra local. As UVs estáticas eram reenviadas a cada quadro.

## Contrato atual

### `FixedStepClock` (`src/core/FixedStepClock.js`)

É o relógio de passos fixos de `Engine` e `Game`, lido de `config.time` (padrões em `CONFIG_DEFAULTS.time`):

| Chave | Padrão | Significado | Referência |
|---|---|---|---|
| `fixedStep` | 1/60 s | segundos por passo fixo | Unity `Fixed Timestep`, Godot `physics_ticks_per_second` |
| `maxDeltaTime` | 0,25 s | maior tempo de quadro contado | Unity `Maximum Allowed Timestep` |
| `maxFixedSteps` | 8 | máximo de passos por quadro | Godot `max_physics_steps_per_frame` (8) |
| `fixedStepBudgetMs` | 16 ms | tempo de parede que os passos de um quadro podem usar (0: sem limite) | — |

- Pelo menos um passo sempre roda quando há um devido.
- Depois do teto (`maxFixedSteps` ou o orçamento de tempo), os passos restantes são **descartados** e contados (`clock.dropped`, `FrameStats` `fixedStepsDropped`). Com carga, o jogo fica mais lento em vez de entrar em espiral.
- 16 ms é um quadro de 60 Hz de trabalho de passo fixo. Um jogo que mantém 60 FPS nunca o atinge.
- A opção `fixedStep` do `Game` ainda vence `config.time.fixedStep`.

### `Level.OnLateUpdate(dt)`

Roda uma vez por quadro, depois dos passos fixos e antes do desenho, em `Engine` e `Game`. Percorre as entidades que têm `OnLateUpdate`. É o lugar de escrever o que o desenho lê do estado dos passos fixos, uma vez só, por mais passos que tenham rodado.

### PBD (`Cloth3D`, `Rope3D`, `HairStrands`, `ScenePbdSet`)

- **`OnFixedUpdate`** avança a simulação. **`OnLateUpdate`** escreve a malha (`Sync`), uma vez por quadro e só se algum passo rodou (`dirty`).
- O rasgo do pano é aplicado depois do passo que o causou, porque o solver só lista os rasgos do último passo.
- **Sono** (`PbdBody3D.Awake`, campos comuns do schema):
  - `offscreenSleep` (s, padrão 0,5; 0 = sempre simula): o corpo para de simular depois de ficar esse tempo fora da vista da câmera principal.
  - `simulationDistance` (m, padrão 0 = qualquer distância): o corpo para de simular além dessa profundidade de vista.
  - Ao acordar, as velocidades e o histórico das âncoras são esquecidos (`PbdSolver.Teleport`), sem salto.
  - A vista vem dos carimbos que `RenderQueue3D.Build(..., stamp)` grava na visão principal: `Mesh.testedAt`, `visibleAt` e `viewDepth`. Sem um renderer que carimbe (prévia estática do Editor, WebGPU por enquanto), o corpo sempre simula.
  - É o mesmo padrão do Unity (`SkinnedMeshRenderer.updateWhenOffscreen`, desligado por padrão) e do LOD/culling de Groom (Unreal).
- **Culling:**
  - as malhas PBD não têm mais `frustumCulled: false`;
  - `HairStrands` guarda os limites das fitas enquanto as escreve (`Geometry3D.SetBounds`, usado por `RenderQueue3D.GetBounds`);
  - pano e corda são medidos pelo renderer a cada versão.

### Envio parcial de vértices

`Geometry3D.MarkUpdated(attributes)` marca só os atributos que mudaram (`attributeVersions`). O renderer reenvia só esses buffers. O cabelo marca posições, normais e tangentes (as UVs nunca mudam). O tubo da corda marca também as UVs, porque elas correm ao longo do comprimento. Chamado sem argumento, `MarkUpdated()` marca todos, como antes.

## Medição

Ver a seção 14 da auditoria (Demos). Na RTX, os números vêm dos jobs `b2` em `tmp/phase2-*`.
