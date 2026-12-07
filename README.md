# WebApp TV

WebApp pessoal para Safari no iPhone e navegadores Desktop. Use uma assinatura autorizada de um provedor compatível com Xtream Codes.

## Execução local

Instale o Node.js 24 e rode `npm ci` e `npm run build`. Copie `.env.example` para `.env`, defina `XTREAM_URL` e execute `npm start`. Acesse http://localhost:3000 e entre com o usuário e a senha do provedor.

Para testar com dados fictícios, defina `DEMO=1` e use qualquer usuário e senha de demonstração. A arte e a mídia de demonstração dependem de serviços externos. Para desenvolvimento com recarga automática da interface, execute `npm start` e, em outro terminal, `npm run dev`. No iPhone conectado à mesma rede, configure `HOST=0.0.0.0` no servidor e abra o IP local do PC na porta 3000. Use uma rede de confiança ao testar por HTTP.

## Docker

```sh
docker build -t webapp-tv .
docker run --rm --env-file .env -p 127.0.0.1:3000:3000 -v webapp-tv-data:/data webapp-tv
```

O volume preserva o SQLite. Para acesso externo, configure um proxy reverso HTTPS e habilite `SECURE_COOKIE=1`. As sessões ficam em memória e precisam de novo login após reiniciar o processo. A publicação deve usar uma instância do app com volume persistente.

## Integração

O backend protege as credenciais da API no navegador e encaminha HLS e vídeo sob demanda. Só configure origens de mídia do provedor em `MEDIA_ORIGINS`, incluindo porta quando aplicável. Use uma URL HTTPS com certificado válido sempre que o provedor oferecer essa opção. Uma URL HTTP transmite credenciais sem criptografia entre o backend e o provedor. HLS e vídeo direto dependem dos codecs suportados pelo navegador. O app não transcodifica mídia. Metadados, arte HTTPS, EPG, áudio e legendas dependem do catálogo e do conteúdo entregue.

Execute `npm run check` para verificar os tipos e a sintaxe do servidor.

## Metadados do TMDB

Obtenha o **API Read Access Token** nas [configurações de API do TMDB](https://www.themoviedb.org/settings/api). Adicione `TMDB_READ_TOKEN` ao `.env`, sem o prefixo `Bearer`, e reinicie o servidor. Em Docker, recrie o contêiner com o ambiente atualizado e mantenha o volume de dados.

A consulta ocorre ao abrir um filme ou série. A ficha fica no SQLite por sete dias e as buscas sem correspondência ficam em cache por um dia. O app mantém os dados do Xtream quando o TMDB está indisponível, quando faltam campos ou quando a identificação é ambígua.
