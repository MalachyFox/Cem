package garden;

import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.LoginEvent;
import com.velocitypowered.api.event.ResultedEvent.ComponentResult;
import net.kyori.adventure.text.Component;

// Installed only on the loopback companion adapter. The host uses local IPC or SSH.
// The public proxy always requires a signed-in account and reserves Cem.
public final class CompanionGate {
    private static boolean reserved(String name){
        int count=Integer.parseInt(System.getenv().getOrDefault("CEM_COUNT","1"));
        for(int i=1;i<=count;i++)if((i==1?"Cem":"Cem"+i).equals(name))return true;
        return false;
    }
    @Subscribe public void login(LoginEvent event){
        var p=event.getPlayer();
        String key=System.getenv("CEM_LINK");
        String host=p.getVirtualHost().map(a->a.getHostString()).orElse("");
        if(key==null || !key.matches("[0-9a-f]{48}") || !host.equals(key+".invalid") ||
           !p.getRemoteAddress().getAddress().isLoopbackAddress() || !reserved(p.getUsername()))
            event.setResult(ComponentResult.denied(Component.text("Reserved connection.")));
    }
}
