package garden;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.LoginEvent;
import com.velocitypowered.api.event.connection.PostLoginEvent;
import com.velocitypowered.api.event.ResultedEvent.ComponentResult;
import net.kyori.adventure.text.Component;
public final class PublicGate {
    @Subscribe public void login(LoginEvent event){
        if(event.getPlayer().getUsername().equalsIgnoreCase("Cem"))
            event.setResult(ComponentResult.denied(Component.text("Cem is reserved for the server companion.")));
    }
    @Subscribe public void notice(PostLoginEvent event){
        String voice = "true".equals(System.getenv("CEM_VOICE")) ?
            " Nearby voice is transcribed on the host PC when voice is active." : "";
        event.getPlayer().sendMessage(Component.text("Cem is an AI player. Chat, game observations and any voice transcripts can go to Codex and persist in its history."+voice));
    }
}
