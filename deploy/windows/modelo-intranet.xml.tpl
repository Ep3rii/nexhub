<!--
  Modelo Intranet: serviço do Windows via WinSW v2.14 (https://github.com/winsw/winsw, MIT).
  Gerado por "node setup.mjs service install" a partir de deploy/windows/modelo-intranet.xml.tpl.
  Não edite a cópia gerada: rode o comando de novo.
-->
<service>
  <id>modelo-intranet</id>
  <name>Modelo Intranet</name>
  <description>Intranet Modelo (Node.js). Dados em {{DATA_DIR}}.</description>
  <executable>{{NODE}}</executable>
  <arguments>"{{SERVER}}" "--env={{ENV_FILE}}"</arguments>
  <workingdirectory>{{ROOT}}</workingdirectory>
  <serviceaccount>
    <domain>NT AUTHORITY</domain>
    <user>LocalService</user>
    <allowservicelogon>true</allowservicelogon>
  </serviceaccount>
  <startmode>Automatic</startmode>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="restart" delay="30 sec"/>
  <resetfailure>1 hour</resetfailure>
  <stoptimeout>15 sec</stoptimeout>
  <stopparentprocessfirst>true</stopparentprocessfirst>
  <logpath>{{DATA_DIR}}\logs</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
</service>
