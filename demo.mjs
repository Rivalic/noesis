/**
 * Self-authored NOESIS training document. Original educational material,
 * created for a local demonstration. No real network logs or personal data.
 */
export const DEMO_DOCUMENT = {
  id: 'noesis-demo',
  title: 'The journey of a network message',
  pages: [
    {
      page: 1,
      text: 'A computer network is a collection of devices that exchange information according to shared rules. A protocol is an agreed set of rules that determines how messages are represented and exchanged. When a large message travels across a packet-switched network, it is divided into smaller units called packets. Each packet carries some of the original data along with information that helps the network forward it. For example, a fictional student sending a short note through a classroom network may have that note represented by several small packets rather than one continuous transmission. Dividing messages into packets makes it possible for several devices to share the same network pathways.',
    },
    {
      page: 2,
      text: 'An address identifies a destination to which information can be forwarded. An Internet Protocol (IP) address is a numerical label used by devices to send and receive packets across IP networks. The Domain Name System (DNS) translates human-readable names into records that can include IP addresses. For example, a learner might remember the fictional name library.example more easily than its numerical address 192.0.2.10. Both the name and address in this example are reserved for illustration. A router is a device that forwards packets between networks based on information about possible paths. Forwarding is the process of sending a packet toward its destination, while routing is the process of deciding which paths should be used.',
    },
    {
      page: 3,
      text: 'A transport protocol defines how communication between applications is managed. The Transmission Control Protocol (TCP) provides a reliable, ordered stream of bytes between two communicating endpoints. It can detect missing segments and arrange for them to be transmitted again. The User Datagram Protocol (UDP) sends separate datagrams without promising their delivery or order. Selecting a transport protocol involves trade-offs between features and application needs. For example, a document transfer often benefits from ordered reliable delivery, whereas a time-sensitive live stream may prefer timely updates over resending every missing unit. Neither protocol alone guarantees that application data is private or authentic.',
    },
    {
      page: 4,
      text: 'Encryption transforms readable information into a form that is intended to be unreadable without the appropriate key. Authentication is the process of checking whether an entity or message is what it claims to be. Integrity means that information has not been altered in an unauthorized way. Transport Layer Security (TLS) is a protocol that can protect communication between applications by using cryptographic mechanisms for confidentiality, integrity, and endpoint authentication. For example, a browser may use TLS when connecting to a legitimate HTTPS site. A secure connection does not establish that every statement on a website is true. Protecting communication also depends on endpoint software, correct configuration, and careful handling of sensitive information.',
    },
  ],
};