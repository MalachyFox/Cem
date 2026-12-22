package garden;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.LoginEvent;
import com.velocitypowered.api.event.connection.PostLoginEvent;
import com.velocitypowered.api.event.ResultedEvent.ComponentResult;
import net.kyori.adventure.text.Component;
public final class PublicGate {
    private static boolean reserved(String name){
        int count=Integer.parseInt(System.getenv().getOrDefault("CEM_COUNT","1"));
        for(int i=1;i<=count;i++)if((i==1?"Cem":"Cem"+i).equalsIgnoreCase(name))return true;
        return false;
    }
    @Subscribe public void login(LoginEvent event){
        if(reserved(event.getPlayer().getUsername()))
            event.setResult(ComponentResult.denied(Component.text("That name is reserved for a server companion.")));
    }
    @Subscribe public void notice(PostLoginEvent event){
        String voice = "true".equals(System.getenv("CEM_VOICE")) ?
            " Nearby voice is transcribed on the host PC when voice is active." : "";
        event.getPlayer().sendMessage(Component.text("Cem companions are AI players. Chat, game observations and any voice transcripts can go to Codex and persist in its history."+voice));
    }
}
