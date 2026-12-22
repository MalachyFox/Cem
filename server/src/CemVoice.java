package cem;

import de.maxhenkel.voicechat.api.*;
import de.maxhenkel.voicechat.api.events.*;
import de.maxhenkel.voicechat.api.audiochannel.*;
import de.maxhenkel.voicechat.api.opus.*;
import java.io.*;
import java.net.*;
import java.nio.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

public final class CemVoice implements VoicechatPlugin {
    private static final int MAX=48000*12;
    private final ByteBuffer pcm=ByteBuffer.allocate(MAX*2).order(ByteOrder.LITTLE_ENDIAN);
    private final ScheduledExecutorService clock=Executors.newSingleThreadScheduledExecutor(r->daemon(r,"Cem speech timer"));
    private final ExecutorService writer=Executors.newSingleThreadExecutor(r->daemon(r,"Cem audio output"));
    private UUID bot,talker,recipient;
    private final List<CemVoice> others=new ArrayList<>();
    private int port;
    private boolean multi;
    private Map<UUID,String> speakers=Map.of();
    // Fabric 1.21.10 uses intermediary names. Newer releases use Mojang names.
    // Only the optional positions feed needs direct access to the game server.
    private static Object read(Object obj,String... names) {
        for(String name:names)try{
            return obj.getClass().getMethod(name).invoke(obj);
        }catch(NoSuchMethodException ignored){
        }catch(ReflectiveOperationException e){throw new IllegalStateException(e);}
        throw new IllegalStateException(obj.getClass().getName()+"."+names[0]+" unavailable");
    }
    private boolean warned;
    private synchronized void report(Exception e){
        if(!warned)System.err.println("[CemVoice] Roster unavailable. "+e);
        warned=true;
    }
    private void refresh(){
        VoicechatConnection link=api.getConnectionOf(bot);
        if(link==null||link.getPlayer()==null)return;
        var level=link.getPlayer().getServerLevel().getServerLevel();
        var game=(Executor)read(level,"getServer","method_8503");
        final DataOutputStream session=out;
        game.execute(()->{
            try{
                Map<UUID,String> names=new HashMap<>();
                StringBuilder rows=new StringBuilder();
                Object list=read(game,"getPlayerList","method_3760");
                for(Object p:(Iterable<?>)read(list,"getPlayers","method_14571")){
                    var id=(UUID)read(p,"getUUID","method_5667");
                    String name=read(read(p,"getName","method_5477"),"getString").toString();
                    if(!name.matches("[a-zA-Z0-9_]{3,16}"))continue;
                    Object world=read(p,"level","serverLevel","method_73183");
                    Object key=read(world,"dimension","method_27983");
                    Object dim=read(key,"identifier","location","method_29177");
                    if(id.equals(bot))continue;
                    names.put(id,name);
                    rows.append(name).append(' ').append(dim).append(' ')
                        .append((int)Math.floor((double)read(p,"getX","method_23317"))).append(' ')
                        .append((int)Math.floor((double)read(p,"getY","method_23318"))).append(' ')
                        .append((int)Math.floor((double)read(p,"getZ","method_23321"))).append('\n');
                }
                synchronized(this){
                    if(!armed||out!=session||stopped)return;
                    speakers=Map.copyOf(names);
                    byte[] bytes=rows.toString().getBytes(StandardCharsets.US_ASCII);
                    if(bytes.length<=16384)send(-8,ByteBuffer.allocate(4+bytes.length).putInt(bytes.length).put(bytes).array());
                }
            }catch(RuntimeException e){report(e);}
        });
    }
    private VoicechatServerApi api;
    private volatile ServerSocket server;
    private volatile Socket client;
    private volatile boolean stopped;
    private DataOutputStream out;
    private OpusDecoder decoder;
    private AudioPlayer playing;
    private boolean armed, skip;
    private boolean announced;
    private long checkConnectionAt;
    private int audible;
    private long last, resumeAt;
    private int range;
    private static Thread daemon(Runnable r,String name) {
        Thread t=new Thread(r,name); t.setDaemon(true); return t;
    }
    private static UUID offline(String name) {
        return UUID.nameUUIDFromBytes(("OfflinePlayer:"+name).getBytes(StandardCharsets.UTF_8));
    }
    public String getPluginId(){return "cemvoice";}
    public void registerEvents(EventRegistration r){
        r.registerEvent(VoicechatServerStartedEvent.class,e->startAll(e.getVoicechat()));
        r.registerEvent(VoicechatServerStoppedEvent.class,e->{shutdown();others.forEach(CemVoice::shutdown);});
        r.registerEvent(MicrophonePacketEvent.class,e->{microphone(e);for(CemVoice v:others)v.microphone(e);});
        r.registerEvent(PlayerDisconnectedEvent.class,e->{
            disconnected(e.getPlayerUuid());for(CemVoice v:others)v.disconnected(e.getPlayerUuid());
        });
    }
    private void startAll(VoicechatServerApi a){
        int count=Integer.parseInt(System.getenv().getOrDefault("CEM_COUNT","1"));
        for(int i=2;i<=count;i++){
            CemVoice v=new CemVoice();
            others.add(v);
            v.start(a,"Cem"+i,45919+i,true);
        }
        start(a,"Cem",Integer.parseInt(System.getenv().getOrDefault("CEM_VOICE_PORT","45918")),count>1);
    }
    private void start(VoicechatServerApi a,String name,int localPort,boolean multi){
        String token=System.getenv("CEM_VOICE_KEY");
        if(token==null || !token.matches("[0-9a-f]{64}"))return;
        api=a;
        bot=offline(name);port=localPort;this.multi=multi;
        clock.scheduleWithFixedDelay(this::tick,100,100,TimeUnit.MILLISECONDS);
        daemon(()->serve(HexFormat.of().parseHex(token)),"Cem local voice").start();
    }
    private static void close(Closeable c){if(c!=null)try{c.close();}catch(IOException ignored){}}
    private synchronized void shutdown(){
        stopped=true;
        close(server);close(client);disarm(false);
        clock.shutdownNow();writer.shutdownNow();
    }
    // 32 byte session secret, then big endian length and little endian PCM16 audio.
    // Negative frame lengths are controls. Only accept local connections.
    private void serve(byte[] key){
        try(ServerSocket s=new ServerSocket(port,1,InetAddress.getByName("127.0.0.1"))){
            server=s;
            System.out.println("[CemVoice] Listening on 127.0.0.1:"+port);
            while(!stopped){
                try(Socket c=s.accept()){
                    client=c;
                    c.setSoTimeout(2500); c.setTcpNoDelay(true);
                    DataInputStream in=new DataInputStream(c.getInputStream());
                    if(!MessageDigest.isEqual(key,in.readNBytes(32)))continue;
                    c.setSoTimeout(0);
                    synchronized(this){out=new DataOutputStream(c.getOutputStream());send(-1,null);}
                    while(!stopped){
                        int n=in.readInt();
                        if(n==-1)arm();
                        else if(n==-2)disarm(false);
                        else if(n==-3)interrupt();
                        else if(n>16 && n<=2400016 && (n-16)%1920==0){
                            byte[] data=new byte[n];in.readFully(data);play(data);
                        }else break;
                    }
                }catch(IOException ex){if(stopped)return;}
                finally{synchronized(this){out=null;client=null;disarm(false);}}
            }
        }catch(IOException ex){if(!stopped)System.err.println("[CemVoice] "+ex.getMessage());}
    }
    private void send(int n,byte[] data){
        final DataOutputStream target=out;
        if(target==null||stopped)return;
        writer.execute(()->{
            try{target.writeInt(n);if(data!=null)target.write(data);target.flush();}
            catch(IOException ex){close(target);}
        });
    }
    private boolean connected(VoicechatConnection c){
        return c!=null && c.isConnected() && !c.isDisabled() && !c.isInGroup();
    }
    private synchronized void disconnected(UUID id){
        if(id.equals(talker))reset();
        if(id.equals(recipient))stopSpeech();
        if(id.equals(bot))disarm(true);
    }
    private ServerPlayer near(UUID id,int radius){
        if(id==null||!speakers.containsKey(id))return null;
        VoicechatConnection c=api.getConnectionOf(id),b=api.getConnectionOf(bot);
        if(!connected(c)||b==null)return null;
        ServerPlayer p=c.getPlayer(),a=b.getPlayer();
        if(a==null||p==null||p.getServerLevel().getServerLevel()!=a.getServerLevel().getServerLevel())return null;
        Position u=p.getPosition(),v=a.getPosition();
        double x=u.getX()-v.getX(),y=u.getY()-v.getY(),z=u.getZ()-v.getZ();
        return x*x+y*y+z*z<=radius*radius?a:null;
    }
    private synchronized void arm(){
        disarm(false);
        speakers=Map.of();
        decoder=api.createDecoder();armed=true;checkConnectionAt=0;send(-2,null);
    }
    // Cem has an authenticated audio bridge instead of a client-side mod.
    // Only publish the virtual connection while the bridge is attached.
    private void updateConnection(boolean online){
        try{
            VoicechatConnection c=api.getConnectionOf(bot);
            if(c==null || c.isInstalled()){announced=false;return;}
            if(c.isConnected()!=online)c.setConnected(online);
            if(online&&c.isDisabled())c.setDisabled(false);
            if(announced!=online){
                VoicechatConnection current=api.getConnectionOf(bot);
                if(current!=null && current.isConnected()==online){
                    announced=online;
                    System.out.println("[CemVoice] Bot voice connected="+online);
                }
            }
        }catch(RuntimeException ignored){} // Player may have left during shutdown.
    }
    private synchronized void disarm(boolean notify){
        boolean active=armed;
        armed=false;interrupt();
        if(active)updateConnection(false);
        if(decoder!=null){decoder.close();decoder=null;}
        if(notify&&active)send(-3,null);
    }
    private synchronized void interrupt(){
        reset();resumeAt=0;
        AudioPlayer old=playing;playing=null;
        if(old!=null)old.stopPlaying();
    }
    private void reset(){
        last=0;talker=null;pcm.clear();audible=0;skip=false;range=24;
        if(decoder!=null)decoder.resetState();
    }
    private synchronized void microphone(MicrophonePacketEvent e){
        VoicechatConnection c=e.getSenderConnection();
        if(!armed || !connected(c))return;
        UUID id=c.getPlayer().getUuid();
        if(!speakers.containsKey(id)||(talker!=null&&!id.equals(talker)))return;
        // In voice activation mode the microphone may send noise or Cem's own
        // reply. Let the current utterance finish before accepting more speech.
        if(playing!=null || System.nanoTime()<resumeAt)return;
        byte[] packet=e.getPacket().getOpusEncodedData();
        if(packet.length==0){if(id.equals(talker))finish();return;}
        if(talker==null && near(id,e.getPacket().isWhispering()?8:24)==null)return;
        talker=id;
        last=System.nanoTime();
        if(skip)return;
        if(e.getPacket().isWhispering())range=8;
        if(near(id,range)==null){skip=true;return;}
        try{
            short[] samples=decoder.decode(packet);
            if(pcm.remaining()<samples.length*2){skip=true;if(audible>48000)send(-7,null);return;}
            long energy=0;
            for(short sample:samples){
                pcm.putShort(sample);
                energy+=(long)sample*sample;
            }
            if(energy>samples.length*100L*100L)audible+=samples.length;
        }catch(RuntimeException ex){skip=true;send(-5,null);}
    }
    private void stopSpeech(){
        AudioPlayer old=playing;playing=null;
        if(old!=null){old.stopPlaying();send(-6,null);}
    }
    private synchronized void tick(){
        if(!armed)return;
        long now=System.nanoTime();
        if(now>=checkConnectionAt){
            checkConnectionAt=now+1000000000L;
            updateConnection(true);
            try{refresh();}catch(RuntimeException e){report(e);} // connecting or respawning
        }
        if(talker!=null&&!speakers.containsKey(talker))reset();
        if(last!=0 && System.nanoTime()-last>450000000L)finish();
        if(playing!=null&&near(recipient,24)==null)stopSpeech();
    }
    private void finish(){
        if(!skip && last!=0 && audible>=5760 && pcm.position()>=24000){
            if(near(talker,range)!=null){
                byte[] all=new byte[16+pcm.position()];
                byte[] speaker=speakers.get(talker).getBytes(StandardCharsets.US_ASCII);
                System.arraycopy(speaker,0,all,0,speaker.length);
                System.arraycopy(pcm.array(),0,all,16,pcm.position());
                send(all.length,all);
            }
        }
        reset();
    }
    private synchronized void play(byte[] bytes){
        String listener=new String(bytes,0,16,StandardCharsets.US_ASCII).trim();
        recipient=speakers.entrySet().stream().filter(e->e.getValue().equalsIgnoreCase(listener))
            .map(Map.Entry::getKey).findFirst().orElse(null);
        ServerPlayer a=armed?near(recipient,24):null;
        if(a==null){send(-6,null);return;}
        reset();
        EntityAudioChannel channel=api.createEntityAudioChannel(UUID.randomUUID(),a);
        if(channel==null){send(-6,null);return;}
        channel.setDistance(24F);
        short[] samples=new short[(bytes.length-16)/2];
        ByteBuffer.wrap(bytes,16,bytes.length-16).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().get(samples);
        AudioPlayer p=api.createAudioPlayer(channel,api.createEncoder(),samples);
        playing=p;
        p.setOnStopped(()->{synchronized(this){
            if(playing==p){
                playing=null;resumeAt=System.nanoTime()+350000000L;send(-6,null);
                System.out.println("[CemVoice] Reply complete");
            }
        }});
        System.out.println("[CemVoice] Playing "+(bytes.length-16)/96+" ms");
        if(multi)send(-9,null); // Forward a companion line only after its range check.
        p.startPlaying();
    }
}
