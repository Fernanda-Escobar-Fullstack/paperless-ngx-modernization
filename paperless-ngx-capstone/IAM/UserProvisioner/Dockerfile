FROM mcr.microsoft.com/dotnet/sdk:8.0 AS build
WORKDIR /src
COPY UserProvisioner.Api.csproj ./
RUN dotnet restore UserProvisioner.Api.csproj
COPY . ./
RUN dotnet publish UserProvisioner.Api.csproj -c Release -o /app/publish --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:8.0 AS runtime
WORKDIR /app
ENV ASPNETCORE_URLS=http://+:8080
COPY --from=build /app/publish ./
EXPOSE 8080
USER $APP_UID
ENTRYPOINT ["dotnet", "UserProvisioner.Api.dll"]
