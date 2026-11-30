# Build each independent Clean Architecture project.
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /workspace
COPY src/OcrService.Domain/OcrService.Domain.csproj src/OcrService.Domain/
COPY src/OcrService.Application/OcrService.Application.csproj src/OcrService.Application/
COPY src/OcrService.Infrastructure/OcrService.Infrastructure.csproj src/OcrService.Infrastructure/
COPY src/OcrService.Api/OcrService.Api.csproj src/OcrService.Api/
RUN dotnet restore src/OcrService.Api/OcrService.Api.csproj
COPY src/ src/
RUN dotnet publish src/OcrService.Api/OcrService.Api.csproj -c Release --no-restore -o /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
COPY --from=build /app/publish ./
ENV ASPNETCORE_URLS=http://0.0.0.0:8000
EXPOSE 8000
USER $APP_UID
ENTRYPOINT ["dotnet", "OcrService.Api.dll"]
