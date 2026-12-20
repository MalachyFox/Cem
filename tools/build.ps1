param([Parameter(Mandatory)] [string]$Java,[Parameter(Mandatory)] [string]$Compiler,[Parameter(Mandatory)] [string]$Velocity,[Parameter(Mandatory)] [string]$VoiceChat)
$ErrorActionPreference='Stop'
$stage='work/build-'+[Guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Force $stage,server/dist|Out-Null
foreach($key in 'CompanionGate','PublicGate','CemVoice'){
    $folder="$stage/$key"
    $voice=($key -eq 'CemVoice')
    $cp=if($voice){$VoiceChat}else{$Velocity}
    & $Java -jar $Compiler -21 -nowarn -proc:none -cp $cp -d $folder "server/src/$key.java"
    if($LASTEXITCODE){throw "Compilation failed for $key"}
    Copy-Item -LiteralPath LICENSE -Destination $folder
    if($voice){Copy-Item server/src/fabric.mod.json $folder}
    else{
        $json=@{id='cem'+$key.ToLowerInvariant();name=$key;version='0.1.0';main='garden.'+$key;authors=@('Cem')}|ConvertTo-Json
        [IO.File]::WriteAllText((Resolve-Path $folder).Path+'\velocity-plugin.json',$json)
    }
    $files=if($voice){@('cem','fabric.mod.json','LICENSE')}else{@('garden','velocity-plugin.json','LICENSE')}
    & tar.exe -a -cf "$stage/$key.zip" -C $folder @files
    if($LASTEXITCODE){throw "Packaging failed for $key"}
    Copy-Item "$stage/$key.zip" "server/dist/$key.jar" -Force
}
Get-ChildItem server/dist -Name
