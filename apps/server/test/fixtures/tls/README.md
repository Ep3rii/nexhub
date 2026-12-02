Certificados **só para testes** (chaves privadas públicas no repositório; nunca use em produção).

Gerados com OpenSSL 3.5:

- `server.crt`/`server.key`: autoassinado, `CN=localhost`, SAN `localhost` e `127.0.0.1`, validade de 100 anos.
- `server.pfx`: o mesmo par em PKCS#12, senha `teste-pfx`.
- `expired.crt`/`expired.key`: válido só em 2020.
- `other.key`: chave que não corresponde a `server.crt`.
