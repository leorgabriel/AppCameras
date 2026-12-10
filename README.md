<p align="center"><img src="docs/logo.svg" width="110" alt="CamApp"></p>

<h1 align="center">CamApp</h1>

<p align="center">Veja suas câmeras IP de casa pelo navegador, no PC ou no celular.<br>
Sem nuvem e sem o app do fabricante: tudo fica na sua rede.</p>

---

**O que dá para fazer:** ver ao vivo (uma câmera ou todas em mosaico), ouvir, falar pela câmera, mover (setas), tirar foto, gravar um trecho, ver as detecções de movimento e criar acessos para outras pessoas da casa.

**Câmeras:** modelos com **RTSP** (porta 554) e, para mover e detectar movimento, **ONVIF**. Já foi usado com câmeras dos apps **Yoosee** e **iCSee/XMeye**. O próprio app testa a sua câmera antes de salvar.

---

## Instalação no Windows

**1. Instale o necessário.** Abra o **PowerShell** e cole:

```powershell
winget install OpenJS.NodeJS.LTS Gyan.FFmpeg Git.Git
```

Feche o PowerShell quando terminar.

**2. Baixe o CamApp.** Abra o PowerShell de novo e cole:

```powershell
cd $HOME
git clone https://github.com/leorgabriel/AppCameras.git CamApp
explorer CamApp
```

**3. Inicie.** Na pasta que abriu, dê **dois cliques em `iniciar-camapp.cmd`**.

Na primeira vez ele instala o que falta (leva cerca de 1 minuto). Depois mostra:
- o **endereço** para abrir (ex.: `https://192.168.0.10:8080`);
- o **usuário `admin` e a senha** do primeiro acesso.

O navegador abre sozinho. Ele vai avisar que a conexão "não é particular": clique em **Avançado → Continuar**. Isso é normal, porque o certificado foi criado pelo seu próprio computador.

> Deixe a janela preta aberta enquanto usar o CamApp. Fechar a janela desliga o app.

**4. Conecte a câmera.** Entre com `admin`, vá em **Conectar câmera** e siga os 4 passos. O botão **Procurar câmeras na rede** encontra o IP sozinho.

---

## Instalação com Docker (Linux, Raspberry Pi, servidor)

```bash
git clone https://github.com/leorgabriel/AppCameras.git camapp && cd camapp
CAMAPP_HOST=192.168.0.10 docker compose up -d --build   # troque pelo IP desta máquina
```

Senha do primeiro acesso: `docker exec camapp cat /data/access.json`. Depois abra `https://<IP>:8080`.

Para atualizar: `git pull` e rode o `docker compose` de novo. As câmeras e contas ficam no volume `camapp-data`.

---

## No dia a dia

- **No celular:** abra o mesmo endereço (o celular precisa estar no mesmo Wi-Fi). No menu do navegador, use **Adicionar à tela inicial** para ter o CamApp como um app.
- **Outras pessoas da casa:** em **Pessoas e grupos**, crie um grupo (ex.: "Moradores"), escolha as câmeras e o que podem fazer (ouvir, mover, falar). Depois crie a pessoa e coloque-a no grupo.
- **Foto e Gravar** salvam o arquivo no aparelho que está assistindo.
- **Detecções:** quando a câmera avisa movimento (ONVIF), o CamApp guarda um clipe curto com miniatura. Ficam na aba da câmera, agrupados por dia.
- **Iniciar junto com o Windows:** aperte `Win + R`, digite `shell:startup` e coloque ali um atalho para o `iniciar-camapp.cmd`.

## Acesso fora de casa

**Não abra a porta 8080 no roteador.** Use uma VPN como o [Tailscale](https://tailscale.com/) (gratuito): instale no PC e no celular, e adicione o endereço Tailscale do PC antes de iniciar:

```bat
set CAMAPP_ALLOWED_HOSTS=100.x.y.z:8080
```

(Coloque essa linha no começo do `iniciar-camapp.cmd`, logo depois de `setlocal`.)

## Esqueci a senha

Com o CamApp fechado, na pasta do projeto:

```powershell
npm run reset-password -w @camapp/server -- admin
```

Ele mostra uma senha temporária. Inicie o CamApp de novo e entre com ela: o app vai pedir uma senha nova. No Docker: `docker exec camapp node packages/server/src/reset-password.ts admin` e depois `docker restart camapp`.

## Configurações (opcionais)

| Variável | Para quê | Padrão |
|---|---|---|
| `CAMAPP_HOST` | IP desta máquina na rede (o `iniciar-camapp.cmd` descobre sozinho) | `127.0.0.1` |
| `CAMAPP_PORT` | Porta | `8080` |
| `CAMAPP_ALLOWED_HOSTS` | Outros endereços aceitos, como o do Tailscale (separe por vírgula) | nenhum |
| `CAMAPP_DATA` | Pasta das câmeras, contas e certificados | `data` |
| `CAMAPP_MOTION_DIR` | Pasta dos clipes de movimento (ex.: outro disco) | `data/motion` |
| `CAMAPP_PASSWORD` | Senha fixa do `admin` | gerada |
| `CAMAPP_WARM` | `0` = só conecta na câmera quando alguém abre (economiza rede, mas a imagem demora alguns segundos para aparecer) | `1` |

## Segurança

- As senhas das câmeras ficam na pasta `data/` deste computador. Proteja essa máquina.
- Algumas câmeras aceitam movimento e fala **sem senha** na rede local. O ideal é deixá-las numa rede separada (rede de convidados ou VLAN).
- Use só com câmeras suas ou que você tenha permissão para acessar.

## Problemas comuns

- **"Este navegador não decodifica o vídeo":** abra pelo endereço `https://`, não `http://`, e use Chrome, Edge ou Safari atualizados.
- **Vídeo não aparece em câmera H.265:** confira se o FFmpeg foi instalado (passo 1) e reinicie o CamApp.
- **Não acha a câmera na busca:** ela precisa estar na mesma rede. Digite o IP manualmente (ele aparece no app do fabricante ou no roteador).

---

<sub>Para desenvolvedores: `npm test` roda os testes; as regras do código estão em [AGENTS.md](AGENTS.md). Licença Apache-2.0, veja [LICENSE](LICENSE) e [NOTICE](NOTICE).</sub>
