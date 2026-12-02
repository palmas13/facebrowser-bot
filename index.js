const { Client, GatewayIntentBits, Partials } = require('discord.js');
require('dotenv').config();

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMessageReactions,
    ],
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User],
});

const TARGET_CHANNEL_ID = process.env.CHANNEL_ID; // Postların atılacağı kanal

client.once('ready', () => {
    console.log(`Bot aktif! ${client.user.tag} olarak giriş yapıldı.`);
});

client.on('messageCreate', async (message) => {
    // Sadece hedef kanalda çalışsın ve botların mesajlarını yoksaysın
    if (message.channel.id !== TARGET_CHANNEL_ID || message.author.bot) return;

    try {
        // Kanal son 10 mesajı çekiyoruz (kullanıcının kendi attığı mesaj hariç önceki 10 mesaj)
        const messages = await message.channel.messages.fetch({ limit: 11 });
        const recentMessages = Array.from(messages.values()).filter(m => m.id !== message.id).slice(0, 10);

        let hasReactedToAll = true;

        for (const targetMsg of recentMessages) {
            // Kendi postuna tepki sayılmasın, kendi eski mesajlarını es geç
            if (targetMsg.author.id === message.author.id) continue;

            // Kullanıcının bu mesaja tepki verip vermediğini kontrol et
            let userReacted = false;
            for (const reaction of targetMsg.reactions.cache.values()) {
                const users = await reaction.users.fetch();
                if (users.has(message.author.id)) {
                    userReacted = true;
                    break;
                }
            }

            if (!userReacted) {
                hasReactedToAll = false;
                break;
            }
        }

        // Eğer son mesajlara yeterince tepki vermediyse
        if (!hasReactedToAll) {
            await message.delete(); // Mesajı kanaldan sil
            
            // Kullanıcıya özelden (DM) kanala yönlendiren uyarı at
            try {
                await message.author.send(
                    `❌ **Facebrowser Kuralı:** Paylaştığın post silindi!\nKendi Facebrowser postunu paylaşmadan önce lütfen <#${TARGET_CHANNEL_ID}> kanalındaki son paylaşımlardan en azından son 10 tanesine tepki vererek etkileşimde bulun.\n\nTepkileri verdikten sonra postunu tekrar paylaşabilirsin!`
                );
            } catch (dmError) {
                console.log(`${message.author.tag} kullanıcısının DM kutusu kapalı olduğu için mesaj gönderilemedi.`);
            }

            console.log(`${message.author.tag} kurala uymadığı için postu silindi ve DM gönderildi.`);
        } else {
            console.log(`${message.author.tag} başarıyla kuralı sağladı ve postunu paylaştı.`);
        }

    } catch (error) {
        console.error("Bir hata oluştu:", error);
    }
});

client.login(process.env.DISCORD_TOKEN);