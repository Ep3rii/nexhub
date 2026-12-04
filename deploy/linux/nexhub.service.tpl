# Nexhub: unit do systemd.
# Gerado por "node setup.mjs service install" a partir de deploy/linux/nexhub.service.tpl.
# Não edite a cópia gerada: rode o comando de novo.
[Unit]
Description=Nexhub
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=nexhub
Group=nexhub
WorkingDirectory={{ROOT}}
ExecStart={{NODE}} {{SERVER}} --env={{ENV_FILE}}
Restart=on-failure
RestartSec=10
TimeoutStopSec=15
KillSignal=SIGTERM
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=read-only
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictSUIDSGID=yes
LockPersonality=yes
UMask=0077
ReadWritePaths={{DATA_DIR}}
{{CAPABILITIES}}

[Install]
WantedBy=multi-user.target
