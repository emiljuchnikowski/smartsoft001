# 🤝 Contributing to @smartsoft001

Thank you for considering contributing to this project! 🎉  
We appreciate your time and effort. Here's how you can help:

---

## 🚀 How to Contribute

1. **Fork the Repository**  
   - Click the "Fork" button in the top-right corner of the repository page.

2. **Clone Your Fork**  
   ```bash
   git clone https://github.com/your-username/smartsoft001.git
   cd utils
   ```

3. **Create a New Branch**  
   Use a descriptive name for your branch:
   ```bash
   git checkout -b feature/your-feature-name
   ```

4. **Make Your Changes**
    - Follow the coding standards and naming conventions used in the project.
    - Write clear, concise, and well-documented code.

5. **Run Tests**  
   Ensure all tests pass before committing your changes:
   ```bash
   npm test
   ```
   Without a broker, the specs of the Kafka and RabbitMQ packages do not run; see "Tests on real brokers" below.

6. **Commit Your Changes**  
   We use the **Conventional Commits** standard for commit messages. Please follow this format:
   ```bash
   <type>(scope?): <description>
   ```

   **Examples**:
    - `feat(shared): add new sort method`
    - `fix(shared): resolve hashing issue`
    - `docs: update README with usage examples`

   **Types**:
    - `feat`: A new feature.
    - `fix`: A bug fix.
    - `docs`: Documentation changes.
    - `style`: Code style changes (formatting, no logic changes).
    - `refactor`: Code restructuring without changing functionality.
    - `test`: Adding or updating tests.
    - `chore`: Maintenance tasks (e.g., updating dependencies).

7. **Push Your Branch**
   ```bash
   git push origin feature/your-feature-name
   ```

8. **Create a Pull Request**
    - Go to the original repository on GitHub.
    - Click "New Pull Request" and select your branch.
    - Provide a clear title and description for your PR.

---

## 🧪 Coding Standards

- Use **TypeScript** for all code.
- Follow the **Clean Code** principles.
- Maintain consistent formatting (use the provided `.eslintrc` and `.prettierrc` configurations).
- When it makes sense, ensure that all changes are covered by tests in Jest. The main `describe` block should begin with the library or application name in the format `app/lib: ClassName`, for example:
   ```javascript
   describe('utils: ArrayService', () => {
      // ...
   });
   ```
---

## 🐇 Tests on real brokers

The specs of `@smartsoft001/ddd-messaging-kafka` and `@smartsoft001/ddd-messaging-rabbitmq` run only when the URL of their broker is set (`KAFKA_BROKERS`, `RABBITMQ_URL`). The `brokers` job of the pull request workflow runs them on real brokers. To run them locally:

1. **Start the brokers the job uses**  
   The RabbitMQ specs also call the management API of the broker, on port 15672 (`RABBITMQ_MANAGEMENT_URL` changes the address).
   ```bash
   docker run -d --name kafka -p 9092:9092 apache/kafka:4.4.0
   docker run -d --name rabbitmq -p 5672:5672 -p 15672:15672 rabbitmq:4.3.8-management
   ```

2. **Build the native binding of the Kafka client**  
   The root `package.json` denies the install script of `@confluentinc/kafka-javascript` in `allowScripts`, which npm 11.17 and later honour (Node 26.14 brings npm 11.21), so `npm install` and `npm ci` leave its binding unbuilt. npm 10, and npm 11.13 and older, do not read `allowScripts` and run the script. Rebuild it past the denial, with the Node.js of `.nvmrc` (26) first on `PATH`: the script takes the prebuilt binary for the `node` first on `PATH`, not for the Node.js npm runs on, and compiles librdkafka from source when it finds none.
   ```bash
   npm rebuild @confluentinc/kafka-javascript --dangerously-allow-all-scripts
   ```

3. **Run the specs with the URLs of the brokers**
   ```bash
   KAFKA_BROKERS=localhost:9092 RABBITMQ_URL=amqp://guest:guest@localhost:5672 npx nx run-many -t test -p ddd-messaging-kafka ddd-messaging-rabbitmq
   ```

---

## 🌲 End-to-end tests of the CRUD shell

The Cypress tests in `packages/crud/shell/angular-e2e` need the Cypress binary. With npm 11.17 and later, `npm install` and `npm ci` do not download it, because the root `package.json` denies the install scripts of all dependencies in `allowScripts`. Download it once for each version of Cypress, then run the tests:

```bash
npx cypress install
npx nx e2e crud-shell-angular-e2e
```

---

## 📜 Pull Request Guidelines

- Ensure your changes are backward-compatible.
- Reference any related issues in your PR description (e.g., `Closes #123`).
- Add or update tests for your changes.

---

## 🛠️ Reporting Issues

If you find a bug or have a feature request:
1. Check if it’s already reported in the [Issues](https://github.com/smartsoft001/utils/issues).
2. If not, create a new issue with a clear and detailed description.

---

## ❤️ Thank You!

Your contributions make this project better for everyone. We’re excited to collaborate with you! 🚀

